import { z } from "zod";
import dotenv from "dotenv";

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().default(4000),
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  JWT_SECRET: z
    .string()
    .min(16, "JWT_SECRET must be at least 16 characters long"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required").optional(),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  ALLOW_PRIVATE_TARGETS: z
    .string()
    .optional()
    .transform((v) => v === "true")
    .default("false"),
});

const parsed = envSchema.safeParse({
  PORT: process.env.PORT,
  NODE_ENV: process.env.NODE_ENV,
  JWT_SECRET: process.env.JWT_SECRET,
  DATABASE_URL: process.env.DATABASE_URL,
  REDIS_URL: process.env.REDIS_URL,
  ALLOW_PRIVATE_TARGETS: process.env.ALLOW_PRIVATE_TARGETS,
});

if (!parsed.success) {
  console.error("❌ CRITICAL: Missing or invalid environment variables:");
  parsed.error.issues.forEach((issue) => {
    console.error(`  - [${issue.path.join(".")}]: ${issue.message}`);
  });
  throw new Error(
    `Missing required environment variables: ${parsed.error.issues
      .map((i) => i.path.join("."))
      .join(", ")}`
  );
}

export const env = parsed.data;

