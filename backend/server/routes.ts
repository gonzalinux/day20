import { Elysia } from "elysia";
import * as Service from "../domain/service";
import {
  CreateRoomRequest,
  UpdateRoomRequest,
  UpdateUserAvailabilityRequest,
  RoomIdParam,
  RoomUserIdParam,
  CreateUserRequest,
  DeleteUsersRequest,
  LoginRoomRequest,
  SelectUserRequest,
  SetPinRequest,
  FeedbackRequest,
  RoomSourceRequest,
} from "./requests.types";
import { jwtAuth, protectedRoutes } from "./auth.ts";
import { UnauthorizedError } from "./errors.types";

const SECURE_COOKIE = Bun.env.BUN_ENV === "production";

export const routes = new Elysia()
  .use(jwtAuth)
  .post(
    "/rooms",
    async ({ body, status }) => {
      const { id, magicToken } = await Service.createRoom(body);
      return status(201, { id, magicToken });
    },
    { body: CreateRoomRequest },
  )
  .post(
    "/rooms/login",
    async ({ body, jwt, cookie: { session } }) => {
      const roomId = body.id;
      const result = await Service.loginRoom(roomId, {
        password: body.password,
        token: body.token,
      });

      let roomMap : Record<string, string> = {}
      if (session !== undefined) {
        const payload = await jwt.verify(session.value)
        if (payload)
        roomMap = {...payload.rooms}
      }
      roomMap[roomId] = ""

      const token = await jwt.sign({rooms: roomMap});
      session.set({
        value: token,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: SECURE_COOKIE,
      });

      return result;
    },
    {body: LoginRoomRequest },
)
  .get(
    "/rooms/:room_id/exists",
    async ({ params }) => {
      const exists = await Service.roomExists(params.room_id);
      return { exists };
    },
    { params: RoomIdParam },
  )
  .post(
    "/feedback",
    async ({ body }) => {
      await Service.submitFeedback(body.message, body.name, body.email);
      return { ok: true };
    },
    { body: FeedbackRequest },
  )
  .use(protectedRoutes)
  .get(
    "/rooms/:room_id/me",
    async ({ params, auth }) => {
      return { roomId: params.room_id, userId: auth.rooms[params.room_id] };
    },
    { params: RoomIdParam },
  )
  .get(
    "/rooms/:room_id/users",
    async ({ params }) => {
      const roomId = params.room_id;
      const users = await Service.getUsersFromRoom(roomId);
      return users;
    },
    { params: RoomIdParam },
  )
  .post(
    "/rooms/:room_id/select-user",
    async ({ params, body, jwt, cookie: { session }, auth }) => {
      const roomId = params.room_id;
      const userId = body.userId;

      const user = await Service.selectUser(roomId, userId, body.pin);

      const rooms = { ...auth.rooms };
      rooms[roomId] = userId;

      const token = await jwt.sign({ rooms });
      session.set({
        value: token,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: SECURE_COOKIE,
      });

      return { userId: body.userId, name: user.name };
    },
    { params: RoomIdParam, body: SelectUserRequest },
  )
  .post(
    "/rooms/:room_id/source",
    async ({ params, body }) => {
      const saved = await Service.setRoomSource(params.room_id, body.source, body.other);
      return { saved };
    },
    { params: RoomIdParam, body: RoomSourceRequest },
  )
  .post(
    "/rooms/:room_id/logout",
    async ({ params, jwt, cookie: { session }, auth }) => {
      const roomId = params.room_id;
      const rooms = { ...auth.rooms };
      rooms[roomId] = "";

      const token = await jwt.sign({ rooms });
      session.set({
        value: token,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: SECURE_COOKIE,
      });

      return { ok: true };
    },
    { params: RoomIdParam },
  )
  .delete(
    "/rooms/:room_id",
    async ({ params, auth }) => {
      const roomId = params.room_id;
      const authUserId = auth.rooms[roomId] ?? "";
      await Service.deleteRoom(roomId, authUserId);
      return { ok: true };
    },
    { params: RoomIdParam },
  )
  .get(
    "/rooms/:room_id",
    async ({ params }) => {
      const roomId = params.room_id;
      return await Service.getRoom(roomId);
    },
    { params: RoomIdParam },
  )
  .patch(
    "/rooms/:room_id",
    async ({ params, body, auth }) => {
      const { id, ...updateFields } = body;
      const updates = {
        ...updateFields,
        id: params.room_id,
      };
      const authUserId = auth.rooms[params.room_id];
      const modified = await Service.updateRoom(updates, authUserId);
      return { modified };
    },
    { params: RoomIdParam, body: UpdateRoomRequest },
  )
  .post(
    "/rooms/:room_id/users",
    async ({ params, body, status, auth }) => {
      const roomId = params.room_id;
      const authUserId = auth.rooms[roomId];
      const user = await Service.addUserToRoom(roomId, { ...body, roomId }, authUserId);
      return status(201, user);
    },
    { params: RoomIdParam, body: CreateUserRequest },
  )
  .delete(
    "/rooms/:room_id/users",
    async ({ params, body, auth }) => {
      const roomId = params.room_id;
      const userIds = body.userIds;
      const authUserId = auth.rooms[roomId];
      const deletedCount = await Service.removeUsersFromRoom(roomId, userIds, authUserId);
      return { deletedCount };
    },
    { params: RoomIdParam, body: DeleteUsersRequest },
  )
  .patch(
    "/rooms/:room_id/users/:user_id",
    async ({ params, body, auth }) => {
      const roomId = params.room_id;
      const authUserId = auth.rooms[roomId] ?? "";
      return await Service.updateUserAvailability(
        roomId,
        authUserId,
        params.user_id,
        body,
      );
    },
    { params: RoomUserIdParam, body: UpdateUserAvailabilityRequest },
  )
  .put(
    "/rooms/:room_id/users/:user_id/pin",
    async ({ params, body, auth }) => {
      const roomId = params.room_id;
      const authUserId = auth.rooms[roomId];
      if (!authUserId) {
        throw new UnauthorizedError("User not selected");
      }
      await Service.setUserPin(roomId, authUserId, params.user_id, body.pin);
      return { ok: true };
    },
    { params: RoomUserIdParam, body: SetPinRequest },
  )
  .delete(
    "/rooms/:room_id/users/:user_id/pin",
    async ({ params, auth }) => {
      const roomId = params.room_id;
      const authUserId = auth.rooms[roomId];
      if (!authUserId) {
        throw new UnauthorizedError("User not selected");
      }
      await Service.removeUserPin(roomId, authUserId, params.user_id);
      return { ok: true };
    },
    { params: RoomUserIdParam },
  );
