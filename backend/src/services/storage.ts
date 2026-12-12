/**
 * Document file storage: S3 when S3_BUCKET is set, otherwise local disk.
 * storage_path in DB is either a local filesystem path or s3://bucket/key.
 */
import fs from "fs";
import path from "path";
import { v4 as uuid } from "uuid";
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, "../../uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const bucket = process.env.S3_BUCKET?.trim() || "";
const region = process.env.S3_REGION?.trim() || "eu-north-1";

let s3: S3Client | null = null;

export function isS3Enabled(): boolean {
  return Boolean(bucket);
}

export function storageMode(): "s3" | "local" {
  return isS3Enabled() ? "s3" : "local";
}

function getS3(): S3Client {
  if (!s3) {
    s3 = new S3Client({
      region,
      // Credentials from AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY (or IAM role).
    });
  }
  return s3;
}

function s3Uri(key: string): string {
  return `s3://${bucket}/${key}`;
}

function parseS3Uri(ref: string): { bucket: string; key: string } | null {
  if (!ref.startsWith("s3://")) return null;
  const without = ref.slice("s3://".length);
  const slash = without.indexOf("/");
  if (slash < 0) return null;
  return { bucket: without.slice(0, slash), key: without.slice(slash + 1) };
}

/** Persist an uploaded file and return the value for document_versions.storage_path. */
export async function saveUpload(
  ownerId: string,
  originalFilename: string,
  buffer: Buffer,
  contentType = "application/octet-stream"
): Promise<string> {
  const safeName = originalFilename.replace(/[^\w.\-()+ ]+/g, "_");
  if (isS3Enabled()) {
    const key = `${ownerId}/${uuid()}-${safeName}`;
    await getS3().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      })
    );
    return s3Uri(key);
  }

  const localPath = path.join(UPLOAD_DIR, `${uuid()}-${safeName}`);
  fs.writeFileSync(localPath, buffer);
  return localPath;
}

/** @deprecated use saveUpload */
export async function savePdf(
  ownerId: string,
  originalFilename: string,
  buffer: Buffer
): Promise<string> {
  return saveUpload(ownerId, originalFilename, buffer, "application/pdf");
}

export async function deleteStored(ref: string | null | undefined): Promise<void> {
  if (!ref) return;
  const s3ref = parseS3Uri(ref);
  if (s3ref) {
    try {
      await getS3().send(
        new DeleteObjectCommand({ Bucket: s3ref.bucket, Key: s3ref.key })
      );
    } catch (err) {
      console.warn("S3 delete failed:", (err as Error).message);
    }
    return;
  }
  if (fs.existsSync(ref)) fs.unlinkSync(ref);
}

export async function readStored(ref: string): Promise<Buffer> {
  const s3ref = parseS3Uri(ref);
  if (s3ref) {
    const out = await getS3().send(
      new GetObjectCommand({ Bucket: s3ref.bucket, Key: s3ref.key })
    );
    const bytes = await out.Body?.transformToByteArray();
    if (!bytes) throw new Error("Empty S3 object");
    return Buffer.from(bytes);
  }
  return fs.readFileSync(ref);
}

export function logStorageConfig(): void {
  if (isS3Enabled()) {
    console.log(`Storage: S3 bucket=${bucket} region=${region}`);
  } else {
    console.log(`Storage: local dir=${UPLOAD_DIR}`);
  }
}
