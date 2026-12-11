import { type ApiClient, ApiError, type SyncOperation } from "@crusherdesk/api-client";
import { useId } from "react";
import { Field, Input } from "@/components/ui/index.ts";
import { useT } from "@/lib/i18n.tsx";
import { invalidInput } from "./operations.tsx";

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
    <Field label={label ?? t("trip.addPhoto")} htmlFor={id}>
      <Input
        id={id}
        name={name}
        type="file"
        accept="image/jpeg,image/png,image/webp"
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

export async function uploadProof(
  api: ApiClient,
  file: File,
  owner: "trip" | "boulder" | "fuel" | "expense" | "payment",
  record: string,
  plant: string,
  attachment: string,
) {
  const { type } = file;
  if (
    (type !== "image/jpeg" && type !== "image/png" && type !== "image/webp") ||
    !file.size ||
    file.size > 2 * 1024 * 1024
  )
    throw invalidInput();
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

export async function uploadRecordProof(api: ApiClient, operations: SyncOperation[], file: File) {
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
