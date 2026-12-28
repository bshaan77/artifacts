import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import type { Readable } from "node:stream";

const directory = process.env.DATA_DIR || "./data";
const Bucket = process.env.S3_BUCKET;
const endpoint = process.env.S3_ENDPOINT || undefined;
const s3 = Bucket ? new S3Client({ endpoint, forcePathStyle: !!endpoint }) : null;
if (!s3) await mkdir(directory, { recursive: true });

// Some S3-compatible stores save streaming checksum trailers as part of the file.
// Send the checksum in a header when using a custom endpoint.
async function checksum(path: string) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest("base64");
}

export async function store(key: string, file: Express.Multer.File) {
  if (!s3) return copyFile(file.path, join(directory, key));
  await s3.send(
    new PutObjectCommand({
      Bucket,
      Key: key,
      ChecksumSHA256: endpoint ? await checksum(file.path) : undefined,
      Body: createReadStream(file.path),
      ContentLength: file.size,
    }),
  );
}

export async function read(key: string) {
  if (!s3) return createReadStream(join(directory, key));
  const response = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
  return response.Body as Readable;
}

export async function remove(key: string) {
  if (!s3) return unlink(join(directory, key));
  await s3.send(new DeleteObjectCommand({ Bucket, Key: key }));
}
