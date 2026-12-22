import { Router } from "express";
import { getMyProfileController, updateMyProfileController } from "../controllers/profileController";
import { authenticate } from "../middlewares/authMiddleware";

const profileRoutes = Router();

profileRoutes.get("/me", authenticate, getMyProfileController);
profileRoutes.patch("/me", authenticate, updateMyProfileController);

export default profileRoutes;
