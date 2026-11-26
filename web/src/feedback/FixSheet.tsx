import { useId, useState } from "react";
import { usePatchFeedback } from "../api/feedbackQueries";
import { errorText } from "../components/SaveForm";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { strings } from "../strings";
import "./feedback.css";

const F = strings.feedback;

/** "Mark fixed…": a required note saying what changed. */
export function FixSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const formId = useId();
  const patch = usePatchFeedback();
  const toast = useToast();
  const [note, setNote] = useState("");
  const ready = note.trim() !== "";
  const save = () =>
    patch.mutate(
      { id, status: "fixed", fixed_note: note.trim() },
      { onSuccess: onClose, onError: (err) => toast.show(errorText(err)) },
    );
  return (
    <Sheet
      open
      title={F.markFixed}
      onClose={onClose}
      footer={
        <button type="submit" form={formId} className="button-main" disabled={!ready || patch.isPending}>
          {F.save}
        </button>
      }
    >
      <form
        id={formId}
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !patch.isPending) save();
        }}
      >
        <label className="fb-note">
          <span className="fb-label">{F.fixNote}</span>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </form>
    </Sheet>
  );
}
