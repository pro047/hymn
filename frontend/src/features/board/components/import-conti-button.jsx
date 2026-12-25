import { Download } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../components/ui/button";
import ImportContiDialog from "./import-conti-dialog";

export default function ImportContiButton({
  disabled,
  postId,
  teams,
  initialWeekOf,
  fixed,
  onImported,
  onOpen,
  className,
}) {
  const [open, setOpen] = useState(false);

  const handleOpen = () => {
    setOpen(true);
    onOpen?.();
  };

  return (
    <>
      <Button disabled={disabled} className={className} onClick={handleOpen}>
        <Download strokeWidth={1.5} />
        우리 팀 콘티로 가져오기
      </Button>
      {open && !disabled ? (
        <ImportContiDialog
          // A fixed week that changes under an open dialog starts it over.
          key={fixed ? `${fixed.teamId}|${fixed.weekOf}` : "free"}
          postId={postId}
          teams={teams}
          initialWeekOf={initialWeekOf}
          fixed={fixed}
          onClose={() => setOpen(false)}
          onImported={onImported}
        />
      ) : null}
    </>
  );
}
