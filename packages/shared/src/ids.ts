import { v7 as uuidv7, validate, version } from "uuid";

/** UUIDv7 for every row (Tech Doc §4). Devices generate these for synced rows. */
export function newId(): string {
  return uuidv7();
}

export function isUuidV7(value: string): boolean {
  return validate(value) && version(value) === 7;
}
