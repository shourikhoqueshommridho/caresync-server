import { Router } from "express";
import aiHealthAssistantRoutes from "./aiHealthAssistantRoutes";
import adminRoutes from "./adminRoutes";
import analyticsRoutes from "./analyticsRoutes";
import appointmentRoutes from "./appointmentRoutes";
import authRoutes from "./authRoutes";
import contactRoutes from "./contactRoutes";
import departmentRoutes from "./departmentRoutes";
import doctorRoutes from "./doctorRoutes";
import healthRoutes from "./healthRoutes";
import paymentRoutes from "./paymentRoutes";
import profileRoutes from "./profileRoutes";
import reviewRoutes from "./reviewRoutes";
import slotRoutes from "./slotRoutes";

const apiRouter = Router();

apiRouter.use("/health", healthRoutes);
apiRouter.use("/auth", authRoutes);
apiRouter.use("/admin", adminRoutes);
apiRouter.use("/analytics", analyticsRoutes);
apiRouter.use("/contact", contactRoutes);
apiRouter.use("/departments", departmentRoutes);
apiRouter.use("/doctors", doctorRoutes);
apiRouter.use("/reviews", reviewRoutes);
apiRouter.use("/slots", slotRoutes);
apiRouter.use("/appointments", appointmentRoutes);
apiRouter.use("/payments", paymentRoutes);
apiRouter.use("/profile", profileRoutes);
apiRouter.use("/ai-health-assistant", aiHealthAssistantRoutes);

export default apiRouter;
