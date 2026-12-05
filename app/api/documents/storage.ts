import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3ServiceException,
  type HeadObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  DOCUMENT_PDF_TYPE,
  DOCUMENT_UPLOAD_CACHE_CONTROL,
  DOCUMENTS,
  MAX_DOCUMENT_UPLOAD_BYTES,
  type DocumentKind,
  type DocumentUploadStatus,
} from "@/lib/document-downloads";
import { reportApiError } from "@/lib/monitoring";
import { r2, R2_BUCKET } from "@/lib/r2";

export type PublishDocumentResult =
  | { status: "published"; document: DocumentUploadStatus }
  | { status: "missing" | "invalid" | "too-large" | "changed" };

function publishedKey(kind: DocumentKind): string {
  return `documents/${DOCUMENTS[kind].fallbackFilename}`;
}

function stagingKey(kind: DocumentKind, uploadId: string): string {
  return `documents/staging/${kind}/${uploadId}.pdf`;
}

async function headDocument(key: string, abortSignal?: AbortSignal): Promise<HeadObjectCommandOutput | null> {
  try {
    return await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: key }), { abortSignal });
  } catch (error) {
    if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) return null;
    throw error;
  }
}

export async function getPublishedDocument(kind: DocumentKind): Promise<DocumentUploadStatus | null> {
  const object = await headDocument(publishedKey(kind), AbortSignal.timeout(5000));
  if (!object) return null;
  if (!object.ContentLength || !object.LastModified) throw new Error("Published PDF metadata is incomplete");
  return { size: object.ContentLength, updatedAt: object.LastModified.toISOString() };
}

export async function getPublishedDocumentUrl(kind: DocumentKind): Promise<string | null> {
  const base = process.env.R2_PUBLIC_URL;
  if (!base) return null;
  const key = publishedKey(kind);
  const url = new URL(base);
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/${key}`;
  url.search = "";
  url.hash = "";

  const object = await headDocument(key, AbortSignal.timeout(1200));
  const version = object?.ETag?.replace(/^"|"$/g, "");
  if (!version) return null;
  url.searchParams.set("v", version);
  return url.toString();
}

export async function prepareDocumentUpload(kind: DocumentKind, size: number) {
  const uploadId = randomUUID();
  const uploadUrl = await getSignedUrl(
    r2,
    new PutObjectCommand({
      Bucket: R2_BUCKET,
      Key: stagingKey(kind, uploadId),
      ContentType: DOCUMENT_PDF_TYPE,
      ContentLength: size,
      CacheControl: DOCUMENT_UPLOAD_CACHE_CONTROL,
    }),
    { expiresIn: 300, signableHeaders: new Set(["cache-control", "content-length", "content-type"]) },
  );
  return { uploadUrl, uploadId };
}

async function readDocumentRange(
  key: string,
  etag: string,
  start: number,
  end: number,
): Promise<string | null> {
  const part = await r2.send(new GetObjectCommand({
    Bucket: R2_BUCKET,
    Key: key,
    IfMatch: etag,
    Range: `bytes=${start}-${end}`,
  }));
  if (part.ContentLength !== end - start + 1) {
    if (part.Body instanceof Readable) part.Body.destroy();
    return null;
  }
  return await part.Body?.transformToString("latin1") ?? null;
}

export async function publishDocument(kind: DocumentKind, uploadId: string): Promise<PublishDocumentResult> {
  const key = stagingKey(kind, uploadId);
  const source = await headDocument(key);
  if (!source) return { status: "missing" };

  const { ContentLength: size, ContentType, ETag } = source;
  if (size && size > MAX_DOCUMENT_UPLOAD_BYTES) return { status: "too-large" };
  if (!size || size < 10 || ContentType !== DOCUMENT_PDF_TYPE || !ETag) return { status: "invalid" };

  const { fallbackFilename, filename } = DOCUMENTS[kind];
  let updatedAt: Date;
  try {
    const [prefix, suffix] = await Promise.all([
      readDocumentRange(key, ETag, 0, 4),
      readDocumentRange(key, ETag, Math.max(0, size - 1024), size - 1),
    ]);
    if (prefix !== "%PDF-" || !suffix || !/%%EOF[\x00\t\n\f\r ]*$/.test(suffix)) {
      return { status: "invalid" };
    }

    const copy = await r2.send(new CopyObjectCommand({
      Bucket: R2_BUCKET,
      Key: publishedKey(kind),
      CopySource: `${R2_BUCKET}/${key}`,
      CopySourceIfMatch: ETag,
      MetadataDirective: "REPLACE",
      ContentType: DOCUMENT_PDF_TYPE,
      CacheControl: "public, max-age=0, must-revalidate",
      ContentDisposition: `attachment; filename="${fallbackFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    }));
    updatedAt = copy.CopyObjectResult?.LastModified ?? new Date();
  } catch (error) {
    if (error instanceof S3ServiceException) {
      if (error.$metadata.httpStatusCode === 404) return { status: "missing" };
      if (error.$metadata.httpStatusCode === 412) return { status: "changed" };
    }
    throw error;
  }

  try {
    await r2.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: key }), { abortSignal: AbortSignal.timeout(2000) });
  } catch (error) {
    reportApiError({ scope: "documents.cleanup", message: error instanceof Error ? error.name : "Unknown error" });
  }

  return { status: "published", document: { size, updatedAt: updatedAt.toISOString() } };
}
