"use client";

import { useState } from "react";
import { Button, Field, Modal, Textarea } from "./ui";

/** Ask for a short reason or note before confirming an action. */
export function ReasonModal({
  title,
  description,
  label,
  confirmLabel,
  initial = "",
  required,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  label: string;
  confirmLabel: string;
  initial?: string;
  required?: boolean;
  onClose: () => void;
  onConfirm: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <Modal title={title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(value.trim());
        }}
        className="space-y-4"
      >
        <p className="text-sm text-stone-600">{description}</p>
        <Field label={label}>
          <Textarea rows={3} maxLength={300} required={required} value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={required && !value.trim()}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
