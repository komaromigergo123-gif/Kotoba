import { ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from './ui';

/** React Router numbers entries from zero on a direct load, including the Pages hash router. */
export function Back({ parent }: { parent: string }) {
  const navigate = useNavigate();
  return (
    <Button
      className="page-back"
      variant="ghost"
      onClick={() => {
        if (history.state?.idx > 0) navigate(-1);
        else navigate(parent, { replace: true });
      }}
    >
      <ArrowLeft size={16} />
      Back
    </Button>
  );
}
