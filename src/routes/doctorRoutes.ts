import { Router } from "express";
import {
  getDoctorController,
  listDoctorsController,
  listFeaturedDoctorsController,
} from "../controllers/doctorController";
import { listPublicReviewsController } from "../controllers/reviewController";

const doctorRoutes = Router();

doctorRoutes.get("/", listDoctorsController);
doctorRoutes.get("/featured", listFeaturedDoctorsController);
doctorRoutes.get("/:id/reviews", listPublicReviewsController);
doctorRoutes.get("/:id", getDoctorController);

export default doctorRoutes;
