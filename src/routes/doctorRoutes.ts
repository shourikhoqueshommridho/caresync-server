import { Router } from "express";
import { getDoctorController, listDoctorsController } from "../controllers/doctorController";
import { listPublicReviewsController } from "../controllers/reviewController";

const doctorRoutes = Router();

doctorRoutes.get("/", listDoctorsController);
doctorRoutes.get("/:id/reviews", listPublicReviewsController);
doctorRoutes.get("/:id", getDoctorController);

export default doctorRoutes;
