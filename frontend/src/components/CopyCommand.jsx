import { useEffect, useState } from 'react';
import './CopyCommand.css';

// A shell command with a copy button. The clipboard API needs a secure context (https or
// localhost) and can be refused, so failure shows a hint instead of breaking.
function CopyCommand({ command, label = 'Copy command' }) {
  const [state, setState] = useState('idle'); // idle | copied | failed

  useEffect(() => {
    if (state === 'idle') return undefined;
    const timer = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  return (
    <div className="copy-command">
      <code className="copy-command-text">{command}</code>
      <button type="button" className="copy-command-button" onClick={copy} aria-label={label}>
        {state === 'copied' ? 'Copied!' : state === 'failed' ? 'Select & copy' : 'Copy'}
      </button>
    </div>
  );
}

export default CopyCommand;
