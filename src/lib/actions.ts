import "server-only";
import type { PostgrestError } from "@supabase/supabase-js";
import type { FormState } from "./validation";

/** Translate database errors into owner-friendly messages (no internals leaked). */
export function dbError(error: PostgrestError | null, fallback = "Could not save. Please try again."): FormState {
  if (!error) return {};
  switch (error.code) {
    case "23503": return { message: "This record is linked to other records (or to a record in another workspace). Unlink or archive instead." };
    case "23505": return { message: "A record with this name already exists in this workspace." };
    case "23514": return { message: "Some values are not allowed (check amounts and dates)." };
    case "42501": return { message: "You do not have permission for this action in this workspace." };
    default:
      console.error("[db]", error.code, error.message);
      return { message: fallback };
  }
}
