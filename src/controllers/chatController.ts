import { Request, Response } from "express";
import Chat from "@models/chatModel";
import Message from "@models/messageModel";
import Friend from "@models/friendModel";
import { getMessageTypeFromMime } from '@utils/messageType';
import { Types } from "mongoose";

export const chatController = {
  // Get all chats for a user
  getChats: async (req: Request, res: Response) => {
    try {
      const userId = req.user?.userId;
      
      const chats = await Chat.find({
        participants: userId,
        isActive: true,
      })
        .populate("participants", "name userName photo isVerified")
        .populate({
          path: "lastMessage",
          populate: {
            path: "sender",
            select: "name userName photo",
          },
        })
        .sort({ lastActivity: -1 });

      // Filter out current user from participants for direct chats
      const formattedChats = chats.map(chat => {
        if (chat.chatType === "direct") {
          const otherParticipant = chat.participants.find(
            (p: any) => p._id.toString() !== userId
          );
          return {
            ...chat.toObject(),
            participant: otherParticipant,
          };
        }
        return chat;
      });

      res.status(200).json({
        success: true,
        data: formattedChats,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: "Error fetching chats",
        error: error.message,
      });
    }
  },

  // Create or get existing direct chat
  createDirectChat: async (req: Request, res: Response) => {
    try {
      const userId = req.user?.userId;
      const { participantId } = req.body;

      // Check if users are friends
      const friendship = await Friend.findOne({
        $or: [
          { user1: userId, user2: participantId },
          { user1: participantId, user2: userId },
        ],
      });

      if (!friendship) {
        return res.status(400).json({
          success: false,
          message: "You can only chat with friends",
        });
      }

      // Check if chat already exists
      let chat = await Chat.findOne({
        participants: { $all: [userId, participantId] },
        chatType: "direct",
      }).populate("participants", "name userName photo isVerified");

      if (!chat) {
        // Create new chat
        chat = new Chat({
          participants: [userId, participantId],
          chatType: "direct",
        });
        await chat.save();
        await chat.populate("participants", "name userName photo isVerified");
      }

      res.status(200).json({
        success: true,
        data: chat,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: "Error creating chat",
        error: error.message,
      });
    }
  },

  // Get messages for a chat
  getMessages: async (req: Request, res: Response) => {
    try {
      const userId = req.user?.userId;
      const { chatId } = req.params;
      const { page = 1, limit = 50 } = req.query;

      // Verify user is participant in chat
      const chat = await Chat.findById(chatId);
      if (!chat || !chat.participants.some(p => p.toString() === userId)) {
        return res.status(403).json({
          success: false,
          message: "Access denied",
        });
      }

      const messages = await Message.find({
        chatId,
        isDeleted: false,
      })
        .populate("sender", "name userName photo")
        .populate("replyTo")
        .sort({ createdAt: -1 })
        .limit(Number(limit))
        .skip((Number(page) - 1) * Number(limit));

      res.status(200).json({
        success: true,
        data: messages.reverse(),
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: "Error fetching messages",
        error: error.message,
      });
    }
  },

  // Send message
  sendMessage: async (req: Request, res: Response) => {
    try {
      const userId = req.user?.userId;
      const { chatId } = req.params;
      const { content, messageType = "text", replyTo } = req.body;

      // Verify user is participant in chat
      const chat = await Chat.findById(chatId);
      if (!chat || !chat.participants.some(p => p.toString() === userId)) {
        return res.status(403).json({
          success: false,
          message: "Access denied",
        });
      }

      let mediaUrl = "";
      let fileName = "";
      let fileSize = 0;

      if (req.file) {
        mediaUrl = `/uploads/${req.file.filename}`;
        fileName = req.file.originalname;
        fileSize = req.file.size;
      }

      const message = new Message({
        sender: userId,
        chatId,
        content,
        messageType: req.file ? getMessageTypeFromMime(req.file.mimetype) : messageType,
        mediaUrl,
        fileName,
        fileSize,
        replyTo,
      });

      await message.save();
      
      // Update chat last activity
      //@ts-ignore
      chat.lastMessage = message._id;
      chat.lastActivity = new Date();
      await chat.save();

      await message.populate("sender", "name userName photo");

      // Emit to other participants via socket
      const io = req.app.get("io");
      chat.participants.forEach(participantId => {
        if (participantId.toString() !== userId) {
          io.to(participantId.toString()).emit("newMessage", {
            chatId,
            message,
          });
        }
      });

      res.status(201).json({
        success: true,
        data: message,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: "Error sending message",
        error: error.message,
      });
    }
  },

  // Mark messages as read
  markAsRead: async (req: Request, res: Response) => {
    try {
      const userId = req.user?.userId;
      const { messageIds } = req.body;

      await Message.updateMany(
        {
          _id: { $in: messageIds },
          "readBy.user": { $ne: userId },
        },
        {
          $push: {
            readBy: {
              user: userId,
              readAt: new Date(),
            },
          },
        }
      );

      res.status(200).json({
        success: true,
        message: "Messages marked as read",
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: "Error marking messages as read",
        error: error.message,
      });
    }
  },
};
