export const DOCUMENT_PDF_TYPE = "application/pdf";
export const MAX_DOCUMENT_UPLOAD_BYTES = 50 * 1024 * 1024;
export const DOCUMENT_UPLOAD_CACHE_CONTROL = "no-store";

export const DOCUMENTS = {
  resume: {
    label: "简历",
    filename: "唐子航-简历.pdf",
    fallbackFilename: "resume-tangzihang.pdf",
    fallbackVersion: "51750aaff",
  },
  portfolio: {
    label: "作品集",
    filename: "唐子航-作品集.pdf",
    fallbackFilename: "portfolio-tangzihang.pdf",
    fallbackVersion: "408107be0",
  },
} as const;

export type DocumentKind = keyof typeof DOCUMENTS;

export type DocumentUploadStatus = { size: number; updatedAt: string };

export function isDocumentKind(kind: unknown): kind is DocumentKind {
  return kind === "resume" || kind === "portfolio";
}

export function getDocumentDownloadUrl(kind: DocumentKind): string {
  return `/api/documents/${kind}`;
}
