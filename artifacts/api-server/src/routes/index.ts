import { Router, type IRouter } from "express";
import healthRouter from "./health";
import billingRouter from "./billing";
import catalogRouter from "./catalog";
import workspaceRouter from "./workspace";
import remindersRouter from "./reminders";

const router: IRouter = Router();

router.use(healthRouter);
router.use(billingRouter);
router.use(catalogRouter);
router.use(workspaceRouter);
router.use(remindersRouter);

export default router;
