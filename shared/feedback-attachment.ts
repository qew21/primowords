export const FEEDBACK_ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024;
export const FEEDBACK_JSON_MAX_BYTES = 512 * 1024;
// Reserve enough room for 60,000 Unicode log characters, text fields and
// multipart boundaries while keeping an 8 MiB attachment below Nginx's 9 MiB.
export const FEEDBACK_MULTIPART_MAX_BYTES = FEEDBACK_ATTACHMENT_MAX_BYTES + 512 * 1024;
