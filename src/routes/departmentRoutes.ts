import { Router } from "express";
import {
  getPublicDepartmentBySlug,
  listPublicDepartments,
} from "../controllers/departmentController";

const departmentRoutes = Router();

departmentRoutes.get("/", listPublicDepartments);
departmentRoutes.get("/:slug", getPublicDepartmentBySlug);

export default departmentRoutes;
