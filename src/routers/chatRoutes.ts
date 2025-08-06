import { Router } from "express";
import { chatController } from "@controllers/chatController";
import { authorize } from "@middlewares/authorization";
import { asyncHandler } from "@shared/asyncHandler";
import { upload } from "@utils/multerConfig";

const router = Router();

// Chat routes
router.get("/", authorize, asyncHandler(chatController.getChats));
router.post("/direct", authorize, asyncHandler(chatController.createDirectChat));
router.get("/:chatId/messages", authorize, asyncHandler(chatController.getMessages));
router.post("/:chatId/messages", authorize, upload.single("media"), asyncHandler(chatController.sendMessage));
router.patch("/messages/read", authorize, asyncHandler(chatController.markAsRead));

export default router;
