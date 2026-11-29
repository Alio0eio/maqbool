import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import {
  loginRequestSchema,
  refreshRequestSchema,
  registerRequestSchema,
  updateProfileRequestSchema,
} from "@workspace/api-zod/auth";
import { candidateProfiles, db, users } from "@workspace/db";
import { eq } from "drizzle-orm";
import {
  generateAccessToken,
  generateRefreshToken,
  hashPassword,
  verifyAccessToken,
  verifyPassword,
  verifyRefreshToken,
} from "../lib/auth";
import { authenticate } from "../middlewares/auth";
import { revokeAccessToken } from "../lib/token-revocation";
import {
  getRefreshToken,
  revokeRefreshToken,
  revokeRefreshTokensForUser,
  storeRefreshToken,
} from "../lib/refresh-token-store";
import { config } from "../config";

type HttpError = Error & { statusCode: number };
const AUTH_COOKIE_PATH = "/api";

function createHttpError(message: string, statusCode: number): HttpError {
  const error = new Error(message) as HttpError;
  error.statusCode = statusCode;
  return error;
}

function setAuthCookies(
  res: Response,
  accessToken: string,
  refreshToken: string,
): void {
  const cookieOptions = {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: "lax" as const,
    path: AUTH_COOKIE_PATH,
  };
  const accessPayload = verifyAccessToken(accessToken);
  const refreshPayload = verifyRefreshToken(refreshToken);

  res.cookie("maqbool_access_token", accessToken, {
    ...cookieOptions,
    maxAge: Math.max(0, accessPayload.exp * 1000 - Date.now()),
  });
  res.cookie("maqbool_refresh_token", refreshToken, {
    ...cookieOptions,
    maxAge: Math.max(0, refreshPayload.exp * 1000 - Date.now()),
  });
}

function clearAuthCookies(res: Response): void {
  res.clearCookie("maqbool_access_token", { path: AUTH_COOKIE_PATH });
  res.clearCookie("maqbool_refresh_token", { path: AUTH_COOKIE_PATH });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

export function createAuthRouter(database: typeof db = db): IRouter {
  const router: IRouter = Router();

  const registerUser =
    (role: "candidate" | "recruiter") =>
    async (req: Request, res: Response, next: NextFunction) => {
      const parsed = registerRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        const validationErrors = parsed.error.issues
          .map(({ path, message }) =>
            `${path.length > 0 ? `${path.join(".")}: ` : ""}${message}`,
          )
          .join("; ");
        next(createHttpError(`Invalid registration data. ${validationErrors}`, 400));
        return;
      }

      const email = parsed.data.email.toLowerCase();
      const { password, name } = parsed.data;

      try {
        const existingUser = await database
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, email))
          .limit(1);

        if (existingUser.length > 0) {
          next(createHttpError("An account with that email already exists", 409));
          return;
        }

        const passwordHash = await hashPassword(password);
        const [user] = await database
          .insert(users)
          .values({
            email,
            passwordHash,
            role,
            name,
          })
          .returning({ id: users.id, email: users.email, name: users.name });

        res.status(201).json({
          message: "User registered successfully",
          user,
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          next(createHttpError("An account with that email already exists", 409));
          return;
        }

        next(createHttpError("Registration failed", 500));
      }
    };

  router.get("/auth/me", authenticate, async (req, res, next) => {
    if (!req.user) {
      next(createHttpError("Authentication required", 401));
      return;
    }

    const userId = Number(req.user.id);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      next(createHttpError("Invalid authentication token", 401));
      return;
    }

    try {
      const [user] = await database
        .select({
          id: users.id,
          email: users.email,
          role: users.role,
          name: users.name,
          avatarUrl: users.avatarUrl,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      if (!user) {
        next(createHttpError("User not found", 404));
        return;
      }

      let profile;
      if (user.role === "candidate") {
        [profile] = await database
          .select()
          .from(candidateProfiles)
          .where(eq(candidateProfiles.userId, user.id))
          .limit(1);
      }

      res.status(200).json({
        id: user.id,
        email: user.email,
        role: user.role,
        name: user.name,
        avatarUrl: user.avatarUrl,
        createdAt: user.createdAt,
        ...(profile ? { profile } : {}),
      });
    } catch (error) {
      next(error);
    }
  });

  router.put("/auth/profile", authenticate, async (req, res, next) => {
    const parsed = updateProfileRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      next(createHttpError("Invalid profile data", 400));
      return;
    }

    if (!req.user) {
      next(createHttpError("Authentication required", 401));
      return;
    }

    const userId = Number(req.user.id);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      next(createHttpError("Invalid authentication token", 401));
      return;
    }

    try {
      const [user] = await database
        .update(users)
        .set({
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.avatarUrl !== undefined
            ? { avatarUrl: parsed.data.avatarUrl }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId))
        .returning({
          id: users.id,
          email: users.email,
          role: users.role,
          name: users.name,
          avatarUrl: users.avatarUrl,
          createdAt: users.createdAt,
        });

      if (!user) {
        next(createHttpError("User not found", 404));
        return;
      }

      res.status(200).json({
        id: user.id,
        email: user.email,
        role: user.role,
        name: user.name,
        avatarUrl: user.avatarUrl,
        createdAt: user.createdAt,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/auth/login", async (req, res, next) => {
    const parsed = loginRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      next(createHttpError("Invalid login data", 400));
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const { password } = parsed.data;

    try {
      const [user] = await database
        .select({
          id: users.id,
          email: users.email,
          passwordHash: users.passwordHash,
          name: users.name,
          role: users.role,
        })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (!user || !(await verifyPassword(password, user.passwordHash))) {
        next(createHttpError("Invalid email or password", 401));
        return;
      }

      const accessToken = generateAccessToken(user.id, {
        role: user.role,
        email: user.email,
        name: user.name,
      });
      const refreshToken = generateRefreshToken(user.id);
      const refreshPayload = verifyRefreshToken(refreshToken);
      storeRefreshToken(refreshPayload.jti, String(user.id), refreshPayload.exp * 1000);
      setAuthCookies(res, accessToken, refreshToken);

      res.status(200).json({
        message: "Login successful",
        token: accessToken,
        accessToken,
        refreshToken,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/auth/logout", authenticate, (req, res, next) => {
    if (!req.authToken) {
      next(createHttpError("Invalid authentication token", 401));
      return;
    }

    revokeAccessToken(req.authToken.jti, req.authToken.exp * 1000);
    revokeRefreshTokensForUser(req.user?.id ?? req.authToken.sub);
    clearAuthCookies(res);
    res.status(200).json({ message: "Logout successful" });
  });

  router.post("/auth/refresh", async (req, res, next) => {
    const parsed = refreshRequestSchema.safeParse({
      refreshToken: req.cookies?.maqbool_refresh_token ?? req.body?.refreshToken,
    });
    if (!parsed.success) {
      clearAuthCookies(res);
      next(createHttpError("Invalid refresh token", 401));
      return;
    }

    try {
      const refreshPayload = verifyRefreshToken(parsed.data.refreshToken);
      const storedToken = getRefreshToken(refreshPayload.jti);

      if (
        !storedToken ||
        storedToken.revoked ||
        storedToken.userId !== refreshPayload.sub ||
        storedToken.expiresAt <= Date.now()
      ) {
        if (storedToken?.revoked) {
          revokeRefreshTokensForUser(storedToken.userId);
        }
        clearAuthCookies(res);
        next(createHttpError("Invalid refresh token", 401));
        return;
      }

      const [user] = await database
        .select({ id: users.id, email: users.email, name: users.name, role: users.role })
        .from(users)
        .where(eq(users.id, Number(refreshPayload.sub)))
        .limit(1);

      if (!user) {
        revokeRefreshToken(refreshPayload.jti);
        clearAuthCookies(res);
        next(createHttpError("Invalid refresh token", 401));
        return;
      }

      revokeRefreshToken(refreshPayload.jti);
      const accessToken = generateAccessToken(user.id, {
        role: user.role,
        email: user.email,
        name: user.name,
      });
      const refreshToken = generateRefreshToken(user.id);
      const nextRefreshPayload = verifyRefreshToken(refreshToken);
      storeRefreshToken(
        nextRefreshPayload.jti,
        String(user.id),
        nextRefreshPayload.exp * 1000,
      );
      setAuthCookies(res, accessToken, refreshToken);

      res.status(200).json({
        message: "Token refreshed successfully",
        accessToken,
        refreshToken,
      });
    } catch (_error) {
      clearAuthCookies(res);
      next(createHttpError("Invalid refresh token", 401));
    }
  });

  router.post("/auth/register", registerUser("candidate"));
  router.post("/auth/register/recruiter", registerUser("recruiter"));

  return router;
}

const router = createAuthRouter();

export default router;