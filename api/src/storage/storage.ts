/**
 * Private file storage for profile photos and identity documents.
 *
 * Production: Supabase Storage through its S3-compatible endpoint, private buckets only. Files are
 * never given public URLs: the API checks who is asking on every request and streams the bytes
 * (same design as the Django backend). Development and tests: a folder on local disk.
 *
 * Keys are opaque (`profile_photos/<profile id>/<photo id>.jpg`): no names, phone numbers or
 * original file names, and the same layout Django used, so existing files keep working.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

import { DeleteObjectCommand, GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

import { config } from "../config.js";

export type Bucket = "profileMedia" | "identityDocs";

export interface Storage {
  save(bucket: Bucket, key: string, data: Buffer, contentType: string): Promise<void>;
  /** The file's bytes, or null when it does not exist. */
  read(bucket: Bucket, key: string): Promise<Buffer | null>;
  remove(bucket: Bucket, key: string): Promise<void>;
}

const SAFE_KEY = /^[a-z_]+\/(?:[0-9a-f-]{36}|[0-9a-f]{32})\/(?:[0-9a-f-]{36}|[0-9a-f]{32})\.[a-z]{2,5}$/;

function checkKey(key: string): void {
  // Keys are built by the API itself; refuse anything else so a bad value can never escape.
  if (!SAFE_KEY.test(key)) throw new Error("Refusing an unexpected storage key");
}

class LocalStorage implements Storage {
  constructor(private readonly root: string) {}

  private path(bucket: Bucket, key: string): string {
    checkKey(key);
    const base = resolve(this.root, bucket === "profileMedia" ? "" : "identity_documents");
    const full = resolve(base, key);
    if (!full.startsWith(base + sep)) throw new Error("Refusing a storage path outside the media folder");
    return full;
  }

  async save(bucket: Bucket, key: string, data: Buffer): Promise<void> {
    const path = this.path(bucket, key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data, { flag: "wx" });
  }

  async read(bucket: Bucket, key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.path(bucket, key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async remove(bucket: Bucket, key: string): Promise<void> {
    await rm(this.path(bucket, key), { force: true });
  }
}

class S3Storage implements Storage {
  private readonly client: S3Client;

  constructor() {
    const { endpoint, region, accessKeyId, secretAccessKey } = config.storage;
    this.client = new S3Client({ endpoint, region, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
  }

  private bucketName(bucket: Bucket): string {
    return bucket === "profileMedia" ? config.storage.profileMediaBucket : config.storage.identityDocsBucket;
  }

  async save(bucket: Bucket, key: string, data: Buffer, contentType: string): Promise<void> {
    checkKey(key);
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucketName(bucket), Key: key, Body: data, ContentType: contentType }),
    );
  }

  async read(bucket: Bucket, key: string): Promise<Buffer | null> {
    checkKey(key);
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucketName(bucket), Key: key }));
      return result.Body ? Buffer.from(await result.Body.transformToByteArray()) : null;
    } catch (error) {
      if (error instanceof NoSuchKey) return null;
      throw error;
    }
  }

  async remove(bucket: Bucket, key: string): Promise<void> {
    checkKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucketName(bucket), Key: key }));
  }
}

let instance: Storage | null = null;

export function storage(): Storage {
  instance ??= config.storage.endpoint ? new S3Storage() : new LocalStorage(resolve(config.storage.mediaRoot));
  return instance;
}
