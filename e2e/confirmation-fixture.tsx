import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { useConfirm } from '../src/components/ConfirmDialog';

type Controls = {
  request: (name: string, deferred?: boolean) => Promise<boolean>;
  calls: string[];
  finish?: (reject?: boolean) => void;
  mount?: (mounted: boolean) => void;
};
const controls: Controls = { request: async () => false, calls: [] };
Object.assign(window, { controls });

function Confirmations() {
  const [confirm, dialog] = useConfirm();
  controls.request = (name, deferred) =>
    confirm({
      title: name,
      confirmLabel: 'Proceed',
      action: () => {
        controls.calls.push(name);
        if (deferred)
          return new Promise<void>((resolve, reject) => {
            controls.finish = (fail) => (fail ? reject(new Error('Action failed.')) : resolve());
          });
      },
    });
  return dialog;
}

function Fixture() {
  const [mounted, mount] = useState(true);
  controls.mount = mount;
  return mounted && <Confirmations />;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
