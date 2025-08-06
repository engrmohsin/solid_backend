import { Router } from "express";
import { groupController } from "@controllers/groupController";
import { authorize } from "@middlewares/authorization";
import { asyncHandler } from "@shared/asyncHandler";
import { upload } from "@utils/multerConfig";

const router = Router();

// Group routes
router.post("/", authorize, upload.single("avatar"), asyncHandler(groupController.createGroup));
router.get("/", authorize, asyncHandler(groupController.getGroups));
router.get("/:groupId/messages", authorize, asyncHandler(groupController.getGroupMessages));
router.post("/:groupId/messages", authorize, upload.single("media"), asyncHandler(groupController.sendGroupMessage));
router.post("/:groupId/members", authorize, asyncHandler(groupController.addMember));

export default router;
