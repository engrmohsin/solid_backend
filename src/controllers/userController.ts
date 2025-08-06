import { Request, Response, NextFunction } from "express";
import User from "@models/userModel";
import { StatusCodes } from "http-status-codes";
import Friend from "@models/friendModel";
import { checkFriendship } from "@services/friendServices";
import FriendRequest from "@models/friendRequestModel";
import BlockedUser from "@models/blockedUserModel";
import mongoose, { Types } from "mongoose";
import { checkFriendRequest } from "@services/friendRequestServices";
import path from "path";
import { unlink } from "fs";

interface FilterParams {
  search?: string;
  distance?: number;
  ageRange?: { min: number; max: number };
  heightRange?: { min: number; max: number };
  gender?: string;
  race?: string;
  relationshipStatus?: string;
  interests?: string[];
  hairColor?: string;
  schoolName?: string;
  profession?: string;
  expectation?: string;
}

interface UserLocation {
  latitude: number;
  longitude: number;
}

// Helper function to calculate distance between two points (Haversine formula)
const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  const R = 6371; // Earth's radius in kilometers
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = 
    Math.sin(dLat/2) * Math.sin(dLat/2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
    Math.sin(dLon/2) * Math.sin(dLon/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
};

// Helper function to convert feet and inches to total inches
const convertHeightToInches = (feet: number, inches: number): number => {
  return (feet * 12) + inches;
};

// Helper function to parse query parameters
const parseFilters = (query: any): FilterParams => {
  const filters: FilterParams = {};

  // Parse search query
  if (query.search && typeof query.search === 'string' && query.search.trim()) {
    filters.search = query.search.trim();
  }
  // Parse distance
  if (query.distance) {
    filters.distance = Number.parseInt(query.distance as string);
  }

  // Parse age range
  if (query.ageRange) {
    try {
      const ageRange = typeof query.ageRange === 'string' 
        ? JSON.parse(decodeURIComponent(query.ageRange))
        : query.ageRange;
      if (ageRange.min !== undefined && ageRange.max !== undefined) {
        filters.ageRange = { min: ageRange.min, max: ageRange.max };
      }
    } catch (error) {
      console.error('Error parsing ageRange:', error);
    }
  }

  // Parse height range (expecting feet and inches, converting to total inches)
  if (query.heightRange) {
    try {
      const heightRange = typeof query.heightRange === 'string'
        ? JSON.parse(decodeURIComponent(query.heightRange))
        : query.heightRange;
      
      if (heightRange.min !== undefined && heightRange.max !== undefined) {
        // If height is provided as feet/inches object
        if (typeof heightRange.min === 'object' && heightRange.min.feet !== undefined) {
          filters.heightRange = {
            min: convertHeightToInches(heightRange.min.feet, heightRange.min.inch || 0),
            max: convertHeightToInches(heightRange.max.feet, heightRange.max.inch || 0)
          };
        } else {
          // If height is provided as total inches
          filters.heightRange = { min: heightRange.min, max: heightRange.max };
        }
      }
    } catch (error) {
      console.error('Error parsing heightRange:', error);
    }
  }

  // Parse simple string filters
  if (query.gender) filters.gender = query.gender as string;
  if (query.race) filters.race = query.race as string;
  if (query.relationshipStatus) filters.relationshipStatus = query.relationshipStatus as string;
  if (query.hairColor) filters.hairColor = query.hairColor as string;
  if (query.schoolName) filters.schoolName = query.schoolName as string;
  if (query.profession) filters.profession = query.profession as string;
  if (query.expectation) filters.expectation = query.expectation as string;

  // Parse array filters
  if (query.interests) {
    filters.interests = typeof query.interests === 'string'
      ? query.interests.split(',').map((i: string) => i.trim())
      : query.interests;
  }

  return filters;
};

const buildMongoQuery = (filters: FilterParams, currentUserId: string) => {
  const query: any = { _id: { $ne: new mongoose.Types.ObjectId(currentUserId) } };

  // Search functionality - searches across multiple fields
  if (filters.search) {
    const searchRegex = { $regex: filters.search, $options: 'i' };
    query.$or = [
      { userName: searchRegex },
      { name: searchRegex }
      // { profession: searchRegex },
      // { 'school.name': searchRegex },
      // { interests: { $in: [searchRegex] } },
      // { 'location.placeName': searchRegex }
    ];
  }

  // Gender filter
  if (filters.gender) {
    query.gender = filters.gender;
  }

  // Race filter
  if (filters.race) {
    query.race = filters.race;
  }

  // Relationship status filter
  if (filters.relationshipStatus) {
    query.relationshipStatus = filters.relationshipStatus;
  }

  // Hair color filter
  if (filters.hairColor) {
    query.hairColor = filters.hairColor;
  }

  // School name filter (searching in school.name)
  if (filters.schoolName) {
    query['school.name'] = { $regex: filters.schoolName, $options: 'i' };
  }

  // Profession filter
  if (filters.profession) {
    query.profession = { $regex: filters.profession, $options: 'i' };
  }

  // Expectation filter
  if (filters.expectation) {
    query.expectation = filters.expectation;
  }

  // Age range filter
  if (filters.ageRange) {
    query.age = {
      $gte: filters.ageRange.min,
      $lte: filters.ageRange.max
    };
  }

  // Height range filter (convert user's feet/inches to total inches for comparison)
  if (filters.heightRange) {
    query.$expr = {
      $and: [
        {
          $gte: [
            { $add: [{ $multiply: ['$height.feet', 12] }, '$height.inch'] },
            filters.heightRange.min
          ]
        },
        {
          $lte: [
            { $add: [{ $multiply: ['$height.feet', 12] }, '$height.inch'] },
            filters.heightRange.max
          ]
        }
      ]
    };
  }

  // Interests filter (array contains any of the specified interests)
  if (filters.interests && filters.interests.length > 0) {
    query.interests = { $in: filters.interests };
  }

  return query;
};

// New function specifically for search
const searchUsers = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  const userId = req.user.userId as string;
  const page = Number.parseInt(req.query.page as string) || 1;
  const limit = Number.parseInt(req.query.limit as string) || 10;
  const skip = (page - 1) * limit;
  const searchQuery = req.query.search as string;

  if (!searchQuery || !searchQuery.trim()) {
    return res.status(StatusCodes.BAD_REQUEST).json({
      success: false,
      message: "Search query is required"
    });
  }

  // Get excluded user IDs (friends, blocked users, etc.)
  const friendships = await Friend.find({
    $or: [{ user1: userId }, { user2: userId }],
  }).lean();
  const friendIds = friendships.map((friendship) =>
    friendship.user1.toString() === userId ? friendship.user2 : friendship.user1
  );

  const blockedUsers = await BlockedUser.find({ blocker: userId }).select("blocked").lean();
  const blockedIds = blockedUsers.map((b) => b.blocked);

  const excludeIds = [...friendIds, ...blockedIds, new Types.ObjectId(userId as string)];

  const searchRegex = { $regex: searchQuery.trim(), $options: 'i' };
  
  const pipeline: any[] = [
    {
      $match: {
        _id: { $nin: excludeIds },
        $or: [
          { userName: searchRegex },
          { name: searchRegex },
          { profession: searchRegex },
          { 'school.name': searchRegex },
          { interests: { $elemMatch: { $regex: searchQuery.trim(), $options: 'i' } } }, // FIXED: Use $elemMatch instead of $in
          { 'location.placeName': searchRegex }
        ]
      }
    },
    {
      $lookup: {
        from: "auths",
        localField: "auth",
        foreignField: "_id",
        as: "auth"
      }
    },
    {
      $unwind: {
        path: "$auth",
        preserveNullAndEmptyArrays: true
      }
    },
    {
      $project: {
        _id: 1,
        userName: 1,
        name: 1,
        age: 1,
        gender: 1,
        race: 1,
        location: 1,
        photo: 1,
        likeReceived: 1,
        likeProfiled: 1,
        profession: 1,
        school: 1,
        interests: 1,
        expectation: 1,
        "auth.email": 1
      }
    },
    { $skip: skip },
    { $limit: limit }
  ];

  const users = await User.aggregate(pipeline);

  // Count total matching documents - FIXED: Also fix the count query
  const total = await User.countDocuments({
    _id: { $nin: excludeIds },
    $or: [
      { userName: searchRegex },
      { name: searchRegex },
      { profession: searchRegex },
      { 'school.name': searchRegex },
      { interests: { $elemMatch: { $regex: searchQuery.trim(), $options: 'i' } } }, // FIXED: Use $elemMatch here too
      { 'location.placeName': searchRegex }
    ]
  });

  const totalPages = Math.ceil(total / limit);

  return res.status(StatusCodes.OK).json({
    success: true,
    message: "Search results retrieved successfully",
    data: {
      users: users || [],
      pagination: {
        page,
        limit,
        total,
        totalPages,
        searchQuery: searchQuery.trim()
      },
    },
  });
};

const get = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  const isAll = req.query.all;
  const userId = req.user.userId as string;

  if (isAll === "true") {
    const page = Number.parseInt(req.query.page as string) || 1;
    const limit = Number.parseInt(req.query.limit as string) || 10;
    const skip = (page - 1) * limit;

    const filters = parseFilters(req.query);
    // If only search is provided (no other filters), use the dedicated search function
    if (filters.search && Object.keys(filters).length === 1) {
      return searchUsers(req, res, next);
    }

    const baseQuery = buildMongoQuery(filters, userId);

    let pipeline: any[] = [];
    let currentUserLocation: UserLocation | null = null;

    if (filters.distance) {
      const currentUser = await User.findById(userId).select('location').lean();
      if (currentUser?.location?.coordinates?.length === 2) {
        currentUserLocation = {
          latitude: currentUser.location.coordinates[1],
          longitude: currentUser.location.coordinates[0]
        };

        pipeline.push({
          $geoNear: {
            near: {
              type: "Point",
              coordinates: [currentUserLocation.longitude, currentUserLocation.latitude],
            },
            distanceField: "distance",
            spherical: true,
            maxDistance: filters.distance * 1000, // km to meters
            query: baseQuery,
          }
        });
      }
    } else {
      pipeline.push({ $match: baseQuery });
    }
    pipeline.push(
      {
        $lookup: {
          from: "friends",
          let: { userId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $or: [
                    { $and: [{ $eq: ["$sender", new mongoose.Types.ObjectId(userId)] }, { $eq: ["$receiver", "$$userId"] }] },
                    { $and: [{ $eq: ["$receiver", new mongoose.Types.ObjectId(userId)] }, { $eq: ["$sender", "$$userId"] }] },
                  ]
                }
              }
            }
          ],
          as: "friendConnection"
        }
      },
      {
        $match: {
          friendConnection: { $size: 0 } // Only users who are NOT friends
        }
      }
    );

    pipeline.push(
      {
        $lookup: {
          from: "auths",
          localField: "auth",
          foreignField: "_id",
          as: "auth"
        }
      },
      {
        $unwind: {
          path: "$auth",
          preserveNullAndEmptyArrays: true
        }
      },
      {
        $project: {
          _id: 1,
          userName: 1,
          name: 1,
          age: 1,
          gender: 1,
          race: 1,
          location: 1,
          photo: 1,
          likeReceived: 1,
          likeProfiled: 1,
          distancePreference: 1,
          expectation: 1,
          "auth.email": 1,
          distanceMiles: { $divide: ["$distance", 1609.344] },
        }
      },
      { $skip: skip },
      { $limit: limit }
    );

    const users = await User.aggregate(pipeline);

    // Count total matching documents (without skip/limit)
    let countQuery: any = {};
    if (filters.distance && currentUserLocation) {
      countQuery = {
        ...baseQuery,
        location: {
          $geoWithin: {
            $centerSphere: [
              [currentUserLocation.longitude, currentUserLocation.latitude],
              filters.distance / 6371, // radius in radians
            ],
          },
        },
      };
    } else {
      countQuery = baseQuery;
    }

    const total = await User.countDocuments(countQuery);
    const totalPages = Math.ceil(total / limit);

    return res.status(StatusCodes.OK).json({
      success: true,
      message: "Success",
      data: {
        users: users || [],
        pagination: {
          page,
          limit,
          total,
          totalPages,
          appliedFilters: filters,
        },
      },
    });
  }

  // If `all` is not true, return specific user profile
  if (userId) {
    const user = await User.findById(userId).populate({ path: "auth", select: "email" }).lean();
    const isFriend = await checkFriendship(req.user.userId, userId);
    const friendRequestStatus = await checkFriendRequest(req.user.userId, userId);
    const userData = { ...user, isFriend, friendRequestStatus };

    return res.status(StatusCodes.OK).json({
      success: true,
      message: "User data retrieved successfully.",
      data: userData,
    });
  }

  const user = await User.findById(req.user.userId).populate({ path: "auth", select: "email" }).lean();
  return res.status(StatusCodes.OK).json({
    success: true,
    message: "User data retrieved successfully.",
    data: user,
  });
};


const findFriends = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  const userId = req.user.userId;
  const page = Number.parseInt(req.query.page as string) || 1;
  const limit = Number.parseInt(req.query.limit as string) || 10;
  const skip = (page - 1) * limit;

  const currentUser = await User.findById(userId).select("location distancePreference").lean();
  const maxDistance =  currentUser!.distancePreference? currentUser!.distancePreference*1609.344: 0;

  const friendships = await Friend.find({
    $or: [{ user1: userId }, { user2: userId }],
  }).lean();
  const friendIds = friendships.map((friendship) =>
    friendship.user1.toString() === userId ? friendship.user2 : friendship.user1
  );

  const pendingRequests = await FriendRequest.find({
    $or: [{ sender: userId }, { receiver: userId }],
    status: "pending",
  }).lean();
  const pendingIds = pendingRequests.map((request) =>
    request.sender.toString() === userId ? request.receiver : request.sender
  );

  const blockedUsers = await BlockedUser.find({ blocker: userId }).select("blocked").lean();
  const blockedIds = blockedUsers.map((b) => b.blocked);

  const excludeIds = [...friendIds, ...pendingIds, ...blockedIds, new Types.ObjectId(userId as string)];
  console.log("maxDistance: ", maxDistance);
  // const miles = currentUser.distancePreference ?? 0;  
  // const maxDistance = Math.max(0, miles * 1_609.344);
  
  const users = await User.aggregate([
    {
      $geoNear: {
      near: currentUser!.location,
      distanceField: "distance",
      maxDistance,
      query: { _id: { $nin: excludeIds } },
      spherical: true,
    },
    },
    {
      $lookup: {
        from: "auths",
        localField: "auth",
        foreignField: "_id",
        as: "auth",
      },
    },
    {
      $unwind: {
        path: "$auth",
        preserveNullAndEmptyArrays: false,
      },
    },
    {
      $project: {
        _id: 1,
        userName: 1,
        age: 1,
        photo: 1,
        "location.type": 1,
        "location.coordinates": 1,
        "location.placeName": 1,
        "auth.email": 1,
        distanceMiles: { $divide: ["$distance", 1609.344] }, // Meters to miles
      },
    },
    { $skip: skip },
    { $limit: limit },
  ]);

  const total = await User.countDocuments({
    _id: { $nin: excludeIds },
    location: {
      $geoWithin: {
        $centerSphere: [currentUser!.location.coordinates, maxDistance / 6378137],
      },
    },
  });

  const totalPages = Math.ceil(total / limit);

  res.status(StatusCodes.OK).json({
    success: true,
    message: "Potential friends retrieved successfully",
    data: {
      users: users.map((user) => ({
        _id: user._id,
        userName: user.userName,
        age: user.age,
        photo: user.photo,
        location: {
          type: user.location.type,
          coordinates: user.location.coordinates,
          placeName: user.location.placeName,
        },
        auth: { email: user.auth.email },
        distanceMiles: user.distanceMiles,
      })),
      pagination: {
        page: page,
        limit: limit,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
    },
  });
};

const update = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  console.log(req.files)
  let shouldResetVerification = false;

  // Check if photos were uploaded (either from files or already processed)
  if (req.body.photo && Array.isArray(req.body.photo) && req.body.photo.length > 0) {
    shouldResetVerification = true;
  }
   // if there are uploaded files
    if (Array.isArray(req.files) && req.files.length > 0) {

      const files = req.files as Express.Multer.File[];
      // map each file to just its filename (or path)
      
    req.body.photo = files
    .map(f => `uploads\\${f.filename}`)
    .filter(Boolean);
    }

  if (shouldResetVerification) {
    req.body.isVerified = false;
    req.body.verificationAttempts = 0;
    req.body.verificationDate = null;
  }
    // Transform interests if they exist in the request body
  if (req.body && typeof req.body === 'object') {
    // Check if the payload contains structured interests
    const possibleInterestCategories = [
      'selfCare', 'sports', 'pets', 'valuesAndAllyship', 'filmAndTV', 
      'personalityAndTraits', 'reading', 'music', 'FoodAndRinks', 
      'traveling', 'creativity', 'goingOut', 'stayingIn'
    ];

    const hasStructuredInterests = possibleInterestCategories.some(
      category => req.body[category] && Array.isArray(req.body[category])
    );

    if (hasStructuredInterests) {
      // Option A: Keep structured format (use this if you updated your model)
      req.body.interests = {};
      possibleInterestCategories.forEach(category => {
        if (req.body[category] && Array.isArray(req.body[category])) {
          req.body.interests[category] = req.body[category];
          delete req.body[category]; // Remove the top-level category
        }
      });
    }
  }

  const user = await User.findByIdAndUpdate(req.user.userId, { $set: req.body }, { new: true });
  console.log("Updated user: ", user);
  return res.status(StatusCodes.OK).json({ success: true, message: "Success", data: user });
};

const UserController = {
  get,
  update,
  findFriends,
};

export default UserController;