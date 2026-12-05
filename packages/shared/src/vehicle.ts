/** Vehicle registrations are compared and stored upper-case with no spaces or punctuation (Tech Doc §6). */
export const normalizeReg = (reg: string): string => reg.toUpperCase().replace(/[^A-Z0-9]/g, "");
