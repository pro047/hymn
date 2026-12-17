import { Upload } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../components/ui/button";
import PostContiDialog from "./post-conti-dialog";

export default function PostContiButton({
  label,
  disabled,
  teams,
  initialWeekOf,
  fixed,
  onPosted,
}) {
  const [open, setOpen] = useState(false);

  const handlePosted = (post) => {
    setOpen(false);
    onPosted(post);
  };

  return (
    <>
      <Button size="sm" disabled={disabled} onClick={() => setOpen(true)}>
        <Upload strokeWidth={1.5} />
        {label}
      </Button>
      {open && !disabled ? (
        <PostContiDialog
          // A fixed week that changes under an open dialog starts it over.
          key={fixed ? `${fixed.teamId}|${fixed.weekOf}` : "free"}
          teams={teams}
          initialWeekOf={initialWeekOf}
          fixed={fixed}
          onClose={() => setOpen(false)}
          onPosted={handlePosted}
        />
      ) : null}
    </>
  );
}
