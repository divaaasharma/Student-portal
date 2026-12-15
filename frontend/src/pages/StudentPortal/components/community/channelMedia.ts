import { fetchChannelAttachment, fetchStudentAttachment } from "../../../../api/student";
import type { StudentChatMessage } from "../../types";
import type { AttachmentItem, AttachmentLoader } from "../personalChat/ChatMedia";
import { fileKind, validateFiles } from "../personalChat/chatUtils";

export function channelAttachments(message: Pick<StudentChatMessage, "id" | "attachment" | "attachments">): AttachmentItem[] {
  if (message.attachments?.length) {
    return message.attachments.map((attachment) => ({ messageId: message.id, attachment }));
  }
  return message.attachment
    ? [{ messageId: message.id, attachment: { ...message.attachment, id: message.id }, legacy: true }]
    : [];
}

export const loadChannelAttachment: AttachmentLoader = (slug, item, signal) =>
  item.legacy
    ? fetchStudentAttachment(item.messageId, signal)
    : fetchChannelAttachment(slug, item.messageId, item.attachment.id, signal);

export function stageCommunityFiles(current: File[], incoming: File[]): { files: File[]; error: string | null } {
  let files = current;
  let error: string | null = null;
  for (const file of incoming) {
    const proposed = [...files, file];
    const issue = fileKind(file) === "audio"
      ? `${file.name}: audio is not supported in Communities.`
      : validateFiles(proposed);
    if (issue) error ??= issue;
    else files = proposed;
  }
  return { files, error };
}

const pastedExtensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
};

export function clipboardImages(clipboard: DataTransfer): File[] {
  const items = Array.from(clipboard.items ?? [])
    .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
  const images = items.length ? items : Array.from(clipboard.files).filter((file) => file.type.startsWith("image/"));
  return images.map((file, i) => {
    const ext = pastedExtensions[file.type];
    return ext && fileKind(file) !== "image"
      ? new File([file], `Pasted image ${i + 1}.${ext}`, { type: file.type })
      : file;
  });
}
