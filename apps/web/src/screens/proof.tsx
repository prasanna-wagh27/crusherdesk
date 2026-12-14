import { type ApiClient, ApiError, type SyncOperation } from "@crusherdesk/api-client";
import { useId } from "react";
import { Field, Input } from "@/components/ui/index.ts";
import { useT } from "@/lib/i18n.tsx";

export function ProofInput({
  name = "proof",
  required,
  label,
  onChange,
}: {
  name?: string;
  required?: boolean;
  label?: string;
  onChange?: (file?: File) => void;
}) {
  const t = useT();
  const id = useId();
  return (
    <Field label={label ?? t("trip.addPhoto")} htmlFor={id} name={name}>
      <Input
        id={id}
        name={name}
        type="file"
        accept="image/*"
        required={required}
        onChange={onChange ? (event) => onChange(event.target.files?.[0]) : undefined}
      />
    </Field>
  );
}

export function pickedPhoto(form: FormData) {
  const file = form.get("proof");
  return file instanceof File && file.size ? file : undefined;
}

export const PROOF_MAX_BYTES = 2 * 1024 * 1024;
type UploadType = "image/jpeg" | "image/png" | "image/webp";
const UPLOAD_TYPES = new Set<string>(["image/jpeg", "image/png", "image/webp"]);
const isUploadType = (type: string): type is UploadType => UPLOAD_TYPES.has(type);
/** Long side (px) of each try, largest first; a phone photo is read fine at 1600 px. */
const SIDES = [2560, 2048, 1600, 1280, 1024];
const QUALITIES = [0.85, 0.72, 0.6];

export const photoError = (reason: "photo_unreadable" | "photo_too_large") =>
  new ApiError(422, "validation", "errors.validation", { keys: [reason], fields: ["proof"] }, "", null);

type Decoded = { width: number; height: number; close?: () => void };
/** Browser image decode and JPEG encode, injectable so the size logic is testable without a DOM. */
export interface PhotoCodec<I extends Decoded = Decoded> {
  decode: (file: Blob) => Promise<I>;
  encode: (image: I, width: number, height: number, quality: number) => Promise<Blob | null>;
}

const browserCodec: PhotoCodec<ImageBitmap> = {
  decode: (file) => createImageBitmap(file, { imageOrientation: "from-image" }),
  encode: (image, width, height, quality) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return Promise.resolve(null);
    context.fillStyle = "#fff"; // JPEG has no transparency
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  },
};

/**
 * Returns a photo the server accepts (JPEG/PNG/WebP, at most 2 MB). A camera photo of 3-6 MB, or a
 * format the server does not take (HEIC), is redrawn as a JPEG with a shorter long side and lower
 * quality until it fits. A file the browser cannot read gets its own message instead of a generic one.
 */
export async function fitPhoto<I extends Decoded>(
  file: File,
  codec: PhotoCodec<I> = browserCodec as unknown as PhotoCodec<I>,
  max = PROOF_MAX_BYTES,
): Promise<File> {
  if (!file.size) throw photoError("photo_unreadable");
  if (UPLOAD_TYPES.has(file.type) && file.size <= max) return file;
  let image: I;
  try {
    image = await codec.decode(file);
  } catch {
    throw photoError("photo_unreadable");
  }
  try {
    const long = Math.max(image.width, image.height);
    if (!long) throw photoError("photo_unreadable");
    const sides = new Set([Math.min(long, SIDES[0] ?? long), ...SIDES.filter((side) => side < long)]);
    for (const side of sides) {
      const scale = side / long;
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      for (const quality of QUALITIES) {
        const blob = await codec.encode(image, width, height, quality);
        if (blob?.size && blob.size <= max)
          return new File([blob], `${file.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`, {
            type: "image/jpeg",
          });
      }
    }
  } finally {
    image.close?.();
  }
  throw photoError("photo_too_large");
}

export async function uploadProof(
  api: ApiClient,
  picked: File,
  owner: "trip" | "boulder" | "fuel" | "expense" | "payment",
  record: string,
  plant: string,
  attachment: string,
) {
  const file = await fitPhoto(picked);
  const { type } = file;
  if (!isUploadType(type) || !file.size || file.size > PROOF_MAX_BYTES) throw photoError("photo_too_large");
  try {
    const upload = await api.upload({
      id: attachment,
      owner_type: owner,
      owner_id: record,
      plant_id: plant,
      kind: "proof",
      mime: type,
      bytes: file.size,
    });
    await api.putFile(upload.upload_url, await file.arrayBuffer(), type);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "duplicate_key") throw error;
  }
  await api.confirmUpload(attachment);
}

export async function uploadRecordProof(api: ApiClient, operations: SyncOperation[], picked: File) {
  const file = await fitPhoto(picked);
  for (const op of operations) {
    const owner =
      op.entity === "expenses"
        ? "expense"
        : op.entity === "payments"
          ? "payment"
          : op.entity === "boulder_entries"
            ? "boulder"
            : op.entity === "fuel_entries"
              ? "fuel"
              : undefined;
    const target = op.payload?.batch_id ?? op.entity_id;
    if (!owner || typeof op.payload?.plant_id !== "string" || target !== op.entity_id) continue;
    await uploadProof(api, file, owner, target, op.payload.plant_id, op.op_id);
  }
}
