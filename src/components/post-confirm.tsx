import { useCallback, useRef, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * The "Do you really want to post?" check used by every Post now button.
 * `ask(title, text)` resolves true on "Yes, post" and false on "Discard" (or when the box is closed).
 * Render `dialog` once in the component.
 */
export interface PostConfirmLabels {
  cancel?: string;
  confirm?: string;
}

export function usePostConfirm(): { ask: (title: string, text: string, labels?: PostConfirmLabels) => Promise<boolean>; dialog: ReactNode } {
  const [state, setState] = useState<{ title: string; text: string; labels?: PostConfirmLabels | undefined } | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const ask = useCallback((title: string, text: string, labels?: PostConfirmLabels) => {
    return new Promise<boolean>((resolve) => {
      resolver.current?.(false);
      resolver.current = resolve;
      setState({ title, text, labels });
    });
  }, []);

  const close = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setState(null);
  };

  const dialog = (
    <AlertDialog open={state !== null} onOpenChange={(open) => { if (!open) close(false); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{state?.title ?? "Post now?"}</AlertDialogTitle>
          <AlertDialogDescription>{state?.text ?? ""}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => close(false)}>{state?.labels?.cancel ?? "Discard"}</AlertDialogCancel>
          <AlertDialogAction onClick={() => close(true)}>{state?.labels?.confirm ?? "Yes, post"}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { ask, dialog };
}
