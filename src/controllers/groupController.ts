import { Request, Response } from "express";
import Message from "@models/messageModel";
import Group from "@models/groupModel";
import { Types } from "mongoose";
import { getMessageTypeFromMime } from '@utils/messageType';

export const groupController = {
  // Create group
  createGroup: async (req: Request, res: Response) => {
    try {
      const userId = req.user?.userId;
      const { name, description, memberIds } = req.body;

      let avatarUrl = "";
      if (req.file) {
        avatarUrl = `/uploads/${req.file.filename}`;
      }

      // Ensure creator is in members list
      const members = [userId, ...memberIds.filter((id: string) => id !== userId)];

      const group = new Group({
        name,
        description,
        avatar: avatarUrl,
        admin: userId,
        members,
      });

      await group.save();
      await group.populate("members", "name userName photo isVerified");
      await group.populate("admin", "name userName photo");

      // Notify members via socket
      const io = req.app.get("io");
      members.forEach((memberId: string) => {
        if (memberId !== userId) {
          io.to(memberId).emit("addedToGroup", group);
        }
      });

      res.status(201).json({
        success: true,
        data: group,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: "Error creating group",
        error: error.message,
      });
    }
  },

  // Get user's groups
  getGroups: async (req: Request, res: Response) => {
    try {
      const userId = req.user?.userId;

      const groups = await Group.find({
        members: userId,
        isActive: true,
      })
        .populate("members", "name userName photo isVerified")
        .populate("admin", "name userName photo")
        .populate({
          path: "lastMessage",
          populate: {
            path: "sender",
            select: "name userName photo",
          },
        })
        .sort({ lastActivity: -1 });

      res.status(200).json({
        success: true,
        data: groups,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: "Error fetching groups",
        error: error.message,
      });
    }
  },

  // Get group messages
  getGroupMessages: async (req: Request, res: Response) => {
    try {
      const userId = req.user?.userId;
      const { groupId } = req.params;
      const { page = 1, limit = 50 } = req.query;

      // Verify user is member of group
      const group = await Group.findById(groupId);
      if (!group || !group.members.some(m => m.toString() === userId)) {
        return res.status(403).json({
          success: false,
          message: "Access denied",
        });
      }

      const messages = await Message.find({
        groupId,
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
        message: "Error fetching group messages",
        error: error.message,
      });
    }
  },

  // Send group message
  sendGroupMessage: async (req: Request, res: Response) => {
    try {
      const userId = req.user?.userId;
      const { groupId } = req.params;
      const { content, messageType = "text", replyTo } = req.body;

      // Verify user is member of group
      const group = await Group.findById(groupId);
      if (!group || !group.members.some(m => m.toString() === userId)) {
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
        groupId,
        content,
        messageType: req.file ? getMessageTypeFromMime(req.file.mimetype) : messageType,
        mediaUrl,
        fileName,
        fileSize,
        replyTo,
      });

      await message.save();
      
      // Update group last activity
      //@ts-ignore
      group.lastMessage = message._id;
      group.lastActivity = new Date();
      await group.save();

      await message.populate("sender", "name userName photo");

      // Emit to group members via socket
      const io = req.app.get("io");
      group.members.forEach(memberId => {
        if (memberId.toString() !== userId) {
          io.to(memberId.toString()).emit("newGroupMessage", {
            groupId,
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
        message: "Error sending group message",
        error: error.message,
      });
    }
  },

  // Add member to group
  addMember: async (req: Request, res: Response) => {
    try {
      const userId = req.user?.userId;
      const { groupId } = req.params;
      const { memberId } = req.body;

      const group = await Group.findById(groupId);
      if (!group) {
        return res.status(404).json({
          success: false,
          message: "Group not found",
        });
      }

      // Check if user is admin
      if (group.admin.toString() !== userId) {
        return res.status(403).json({
          success: false,
          message: "Only admin can add members",
        });
      }

      // Check if member already exists
      if (group.members.some(m => m.toString() === memberId)) {
        return res.status(400).json({
          success: false,
          message: "User is already a member",
        });
      }

      group.members.push(new Types.ObjectId(memberId));
      await group.save();
      await group.populate("members", "name userName photo isVerified");

      // Notify new member
      const io = req.app.get("io");
      io.to(memberId).emit("addedToGroup", group);

      res.status(200).json({
        success: true,
        data: group,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: "Error adding member",
        error: error.message,
      });
    }
  },
};
