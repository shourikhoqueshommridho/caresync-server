import { Types } from "mongoose";
import { Department, type DepartmentDocument } from "../models/Department";
import { DoctorProfessionalProfile } from "../models/DoctorProfessionalProfile";
import { User, type UserDocument } from "../models/User";
import type { SupportedCurrency } from "../types/booking";
import type {
  DoctorDepartmentRef,
  DoctorListQuery,
  DoctorListResponseData,
  DoctorResponseData,
  DoctorSortValue,
  FeaturedDoctor,
  FeaturedDoctorsQuery,
  FeaturedDoctorsResponseData,
  PublicDoctor,
} from "../types/doctor";
import type { PublicProfessionalProfile } from "../types/doctorProfile";
import {
  loadApprovedProfessionalProfilesMap,
  toPublicProfessionalProfile,
} from "./doctorProfileService";
import { escapeRegex } from "../utils/adminValidator";
import { AppError } from "../utils/appError";
import { buildPagination } from "../utils/pagination";

const PUBLIC_DOCTOR_FIELDS =
  "name profileImage bio location departmentId specialties consultationFeeMinorUnits consultationCurrency createdAt";

const SORT_MAP: Record<DoctorSortValue, Record<string, 1 | -1>> = {
  name: { name: 1 },
  "-name": { name: -1 },
  createdAt: { createdAt: 1 },
  "-createdAt": { createdAt: -1 },
  fee: { consultationFeeMinorUnits: 1 },
  "-fee": { consultationFeeMinorUnits: -1 },
};

function publicOperatorFilter(): Record<string, unknown> {
  return { role: "OPERATOR", isActive: true, operatorApprovalStatus: "APPROVED" };
}

async function buildFilter(query: DoctorListQuery): Promise<Record<string, unknown>> {
  const filter = publicOperatorFilter();

  if (query.search !== undefined) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    filter["$or"] = [
      { name: pattern },
      { bio: pattern },
      { location: pattern },
      { specialties: pattern },
    ];
  }

  if (query.department !== undefined) {
    if (Types.ObjectId.isValid(query.department)) {
      filter["departmentId"] = new Types.ObjectId(query.department);
    } else {
      const department = await Department.findOne({ slug: query.department, isActive: true }).select(
        "_id name",
      );
      if (!department) {
        // Unknown department slug: no matches rather than an error or a full listing.
        filter["_id"] = { $in: [] };
      } else {
        const namePattern = new RegExp(`^${escapeRegex(department.name)}$`, "i");
        const approvedSpecialtyProfiles = await DoctorProfessionalProfile.find({
          verificationStatus: "APPROVED",
          "approvedSnapshot.specialties": namePattern,
        }).select("operatorId");
        const specialtyOperatorIds = approvedSpecialtyProfiles.map((profile) => profile.operatorId);

        const departmentConditions: Record<string, unknown>[] = [
          { departmentId: department._id },
        ];
        if (specialtyOperatorIds.length > 0) {
          departmentConditions.push({ _id: { $in: specialtyOperatorIds } });
        }

        if (filter["$or"] !== undefined) {
          filter["$and"] = [{ $or: filter["$or"] }, { $or: departmentConditions }];
          delete filter["$or"];
        } else {
          filter["$or"] = departmentConditions;
        }
      }
    }
  }

  if (query.location !== undefined) {
    filter["location"] = new RegExp(escapeRegex(query.location), "i");
  }

  if (query.condition !== undefined) {
    filter["specialties"] = new RegExp(escapeRegex(query.condition), "i");
  }

  if (query.minFeeMinorUnits !== undefined || query.maxFeeMinorUnits !== undefined) {
    const range: Record<string, number> = {};
    if (query.minFeeMinorUnits !== undefined) {
      range["$gte"] = query.minFeeMinorUnits;
    }
    if (query.maxFeeMinorUnits !== undefined) {
      range["$lte"] = query.maxFeeMinorUnits;
    }
    filter["consultationFeeMinorUnits"] = range;
  }

  return filter;
}

function toPublicDoctor(
  doctor: UserDocument,
  departmentsById: Map<string, DepartmentDocument>,
  professionalProfilesById: Map<string, PublicProfessionalProfile>,
): PublicDoctor {
  const id = (doctor._id as Types.ObjectId).toString();
  const result: PublicDoctor = {
    id,
    name: doctor.name,
    specialties: doctor.specialties ? [...doctor.specialties] : [],
    currency: doctor.consultationCurrency ?? ("BDT" as SupportedCurrency),
    createdAt: doctor.createdAt.toISOString(),
  };

  if (doctor.profileImage !== undefined && doctor.profileImage.length > 0) {
    result.profileImage = doctor.profileImage;
  }
  if (doctor.bio !== undefined && doctor.bio.length > 0) {
    result.bio = doctor.bio;
  }
  if (doctor.location !== undefined && doctor.location.length > 0) {
    result.location = doctor.location;
  }
  if (doctor.consultationFeeMinorUnits !== undefined) {
    result.consultationFeeMinorUnits = doctor.consultationFeeMinorUnits;
  }
  if (doctor.departmentId !== undefined) {
    const department = departmentsById.get(doctor.departmentId.toString());
    if (department) {
      const ref: DoctorDepartmentRef = {
        id: (department._id as Types.ObjectId).toString(),
        name: department.name,
        slug: department.slug,
      };
      result.department = ref;
    }
  }
  const professionalProfile = professionalProfilesById.get(id);
  if (professionalProfile) {
    result.professionalProfile = professionalProfile;
  }

  return result;
}

async function loadDepartments(doctors: UserDocument[]): Promise<Map<string, DepartmentDocument>> {
  const ids = doctors
    .map((doctor) => doctor.departmentId)
    .filter((id): id is Types.ObjectId => id !== undefined);
  const uniqueIds = [...new Set(ids.map((id) => id.toString()))];
  if (uniqueIds.length === 0) {
    return new Map();
  }
  const departments = await Department.find({
    _id: { $in: uniqueIds.map((id) => new Types.ObjectId(id)) },
  });
  return new Map(departments.map((department) => [(department._id as Types.ObjectId).toString(), department]));
}

export async function listDoctors(query: DoctorListQuery): Promise<DoctorListResponseData> {
  const filter = await buildFilter(query);
  const skip = (query.page - 1) * query.limit;
  const sort: Record<string, 1 | -1> = { ...SORT_MAP[query.sort], _id: 1 };

  const [doctors, total] = await Promise.all([
    User.find(filter)
      .select(PUBLIC_DOCTOR_FIELDS)
      .sort(sort)
      .skip(skip)
      .limit(query.limit),
    User.countDocuments(filter),
  ]);

  const doctorIds = doctors.map((doctor) => doctor._id as Types.ObjectId);
  const [departmentsById, professionalProfilesById] = await Promise.all([
    loadDepartments(doctors),
    loadApprovedProfessionalProfilesMap(doctorIds),
  ]);
  return {
    doctors: doctors.map((doctor) =>
      toPublicDoctor(doctor, departmentsById, professionalProfilesById),
    ),
    pagination: buildPagination(query.page, query.limit, total),
  };
}

export async function getDoctorById(id: string): Promise<DoctorResponseData> {
  const doctor = await User.findOne({ ...publicOperatorFilter(), _id: new Types.ObjectId(id) }).select(
    PUBLIC_DOCTOR_FIELDS,
  );
  if (!doctor) {
    throw new AppError("Doctor not found or unavailable.", 404, "DOCTOR_NOT_FOUND");
  }

  const doctorObjectId = doctor._id as Types.ObjectId;
  const departmentIds = doctor.departmentId !== undefined ? [doctor.departmentId] : [];
  const [departments, professionalProfilesById] = await Promise.all([
    departmentIds.length ? Department.find({ _id: { $in: departmentIds } }) : Promise.resolve([]),
    loadApprovedProfessionalProfilesMap([doctorObjectId]),
  ]);
  const departmentsById = new Map(
    departments.map((department) => [(department._id as Types.ObjectId).toString(), department]),
  );

  return { doctor: toPublicDoctor(doctor, departmentsById, professionalProfilesById) };
}

const FEATURED_DOCTOR_USER_FIELDS = "name profileImage departmentId";

function toFeaturedDoctor(
  doctor: UserDocument,
  departmentsById: Map<string, DepartmentDocument>,
  professionalProfile: PublicProfessionalProfile,
): FeaturedDoctor {
  const id = (doctor._id as Types.ObjectId).toString();
  const result: FeaturedDoctor = {
    id,
    name: doctor.name,
    specialties: professionalProfile.specialties ? [...professionalProfile.specialties] : [],
    consultationModes: professionalProfile.consultationInfo?.consultationModes
      ? [...professionalProfile.consultationInfo.consultationModes]
      : [],
  };

  if (doctor.profileImage !== undefined && doctor.profileImage.length > 0) {
    result.profileImage = doctor.profileImage;
  }
  if (doctor.departmentId !== undefined) {
    const department = departmentsById.get(doctor.departmentId.toString());
    if (department) {
      result.department = {
        id: (department._id as Types.ObjectId).toString(),
        name: department.name,
        slug: department.slug,
      };
    }
  }
  if (professionalProfile.designation !== undefined && professionalProfile.designation.length > 0) {
    result.designation = professionalProfile.designation;
  }
  if (professionalProfile.yearsOfExperience !== undefined) {
    result.yearsOfExperience = professionalProfile.yearsOfExperience;
  }
  if (professionalProfile.consultationInfo?.consultationFeeMinorUnits !== undefined) {
    result.consultationFeeMinorUnits =
      professionalProfile.consultationInfo.consultationFeeMinorUnits;
    if (professionalProfile.consultationInfo.consultationCurrency !== undefined) {
      result.currency = professionalProfile.consultationInfo.consultationCurrency;
    }
  }
  if (professionalProfile.verifiedAt !== undefined) {
    result.verifiedAt = professionalProfile.verifiedAt;
  }

  return result;
}

/**
 * Returns publicly eligible Featured Doctors sourced strictly from
 * Admin-approved `DoctorProfessionalProfile.approvedSnapshot` documents
 * joined with active, approved `OPERATOR` User accounts.
 *
 * Excludes pending, rejected, unsubmitted, unapproved, and suspended doctors.
 * Never exposes drafts, submitted snapshots, supportingDocumentUrl, adminNotes,
 * rejectionReason, or private account fields.
 */
export async function listFeaturedDoctors(
  query: FeaturedDoctorsQuery,
): Promise<FeaturedDoctorsResponseData> {
  const profiles = await DoctorProfessionalProfile.find({
    verificationStatus: "APPROVED",
    approvedSnapshot: { $exists: true, $ne: null },
  })
    .select("operatorId approvedSnapshot approvedAt reviewedAt")
    .sort({ approvedAt: -1, reviewedAt: -1, _id: 1 });

  if (profiles.length === 0) {
    return { doctors: [] };
  }

  const orderedEntries: Array<{
    operatorId: Types.ObjectId;
    publicProfile: PublicProfessionalProfile;
  }> = [];
  const seenIds = new Set<string>();

  for (const profile of profiles) {
    const key = profile.operatorId.toString();
    if (seenIds.has(key)) {
      continue;
    }
    const publicProfile = toPublicProfessionalProfile(
      profile.approvedSnapshot,
      profile.approvedAt,
      profile.approvedSnapshot ? profile.reviewedAt : undefined,
    );
    if (!publicProfile) {
      continue;
    }
    seenIds.add(key);
    orderedEntries.push({ operatorId: profile.operatorId, publicProfile });
  }

  if (orderedEntries.length === 0) {
    return { doctors: [] };
  }

  const candidateIds = orderedEntries.map((entry) => entry.operatorId);
  const eligibleUsers = await User.find({
    ...publicOperatorFilter(),
    _id: { $in: candidateIds },
  }).select(FEATURED_DOCTOR_USER_FIELDS);

  if (eligibleUsers.length === 0) {
    return { doctors: [] };
  }

  const usersById = new Map(
    eligibleUsers.map((user) => [(user._id as Types.ObjectId).toString(), user]),
  );

  const selected: Array<{ user: UserDocument; publicProfile: PublicProfessionalProfile }> = [];
  for (const entry of orderedEntries) {
    const user = usersById.get(entry.operatorId.toString());
    if (!user) {
      continue;
    }
    selected.push({ user, publicProfile: entry.publicProfile });
    if (selected.length >= query.limit) {
      break;
    }
  }

  if (selected.length === 0) {
    return { doctors: [] };
  }

  const departmentIds = [
    ...new Set(
      selected
        .map((item) => item.user.departmentId)
        .filter((id): id is Types.ObjectId => id !== undefined)
        .map((id) => id.toString()),
    ),
  ];

  const departments =
    departmentIds.length > 0
      ? await Department.find({
          _id: { $in: departmentIds.map((id) => new Types.ObjectId(id)) },
          isActive: true,
        })
      : [];

  const departmentsById = new Map(
    departments.map((department) => [(department._id as Types.ObjectId).toString(), department]),
  );

  return {
    doctors: selected.map((item) =>
      toFeaturedDoctor(item.user, departmentsById, item.publicProfile),
    ),
  };
}
