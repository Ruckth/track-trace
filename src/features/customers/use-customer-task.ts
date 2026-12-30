import { useRef, useState } from "react";
import { localizeError, useI18n } from "@/lib/i18n";
import { errorCode } from "../../../shared/errors";
import { useCustomersCopy } from "./customers-copy";

/** Runs one change at a time and says what went wrong, beside the form or wherever `failed` puts it. */
export function useCustomerTask(failed?: (message: string) => void) {
  const { t } = useI18n();
  const copy = useCustomersCopy();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(work: () => Promise<unknown>) {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError("");
    let failure: { cause: unknown } | null = null;
    try { await work(); }
    catch (cause) { failure = { cause }; }
    running.current = false;
    setBusy(false);
    if (!failure) return true;
    const message = copy.errors[errorCode(failure.cause) ?? ""] ?? localizeError(failure.cause, t);
    if (failed) failed(message);
    else setError(message);
    return false;
  }
  return { busy, error, run, clear: () => setError("") };
}
