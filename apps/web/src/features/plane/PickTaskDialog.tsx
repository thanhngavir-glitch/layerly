import { useEffect, useId, useRef, useState } from 'react';
import { errorMessage } from '../../app/api.js';
import { Dialog } from '../../ui/Dialog.js';
import { planeTasks, type PlaneProject, type PlaneTask } from './plane-links.js';

const PAUSE_MS = 300;

export function PickTaskDialog({
  name,
  onPick,
  onClose,
}: {
  name: string;
  onPick: (task: PlaneTask) => Promise<void>;
  onClose: () => void;
}) {
  const [projects, setProjects] = useState<PlaneProject[]>();
  const [projectId, setProjectId] = useState<string>();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [tasks, setTasks] = useState<PlaneTask[]>();
  const [isLinking, setLinking] = useState(false);
  // Two, so that a search that answers late does not take away why a link failed.
  const [searchError, setSearchError] = useState<string>();
  const [linkError, setLinkError] = useState<string>();
  const error = linkError ?? searchError;
  const input = useRef<HTMLInputElement>(null);
  const ids = { project: useId(), task: useId() };
  const fail = (error: unknown) => setSearchError(errorMessage(error));

  // Not `autoFocus`: the dialog could then not tell where the focus was before it opened.
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    planeTasks.projects().then((answer) => {
      setProjects(answer.projects);
      setProjectId(answer.projects[0]?.id);
    }, fail);
  }, []);
  useEffect(() => {
    const pause = setTimeout(() => setSearch(typed.trim()), PAUSE_MS);
    return () => clearTimeout(pause);
  }, [typed]);
  useEffect(() => {
    if (!projectId) return;
    let isCurrent = true;
    planeTasks.tasks(projectId, search).then(
      (answer) => {
        if (!isCurrent) return;
        setTasks(answer.tasks);
        setSearchError(undefined);
      },
      (error) => {
        if (!isCurrent) return;
        setTasks(undefined);
        fail(error);
      },
    );
    // An answer that comes late is about a search that nobody sees any more.
    return () => void (isCurrent = false);
  }, [projectId, search]);

  const pick = (task: PlaneTask) => {
    if (isLinking) return;
    setLinking(true);
    setLinkError(undefined);
    onPick(task).catch((error) => {
      setLinkError(errorMessage(error));
      setLinking(false);
    });
  };

  return (
    <Dialog title={`Link “${name}” to a Plane task`} onClose={onClose}>
      {projects?.length === 0 ? (
        <p className="dlg-hint">You are in no project in Plane.</p>
      ) : (
        <>
          <div className="form-row">
            <label htmlFor={ids.project}>Project</label>
            <select
              className="input"
              id={ids.project}
              value={projectId ?? ''}
              onChange={(event) => {
                setTasks(undefined);
                setProjectId(event.target.value);
              }}
            >
              {projects?.map((project) => (
                <option key={project.id} value={project.id}>
                  {`${project.name} (${project.identifier})`}
                </option>
              ))}
            </select>
            <p className="dlg-hint">Only the projects that you are in.</p>
          </div>
          <div className="form-row">
            <label htmlFor={ids.task}>Task</label>
            <input
              ref={input}
              className="input"
              id={ids.task}
              placeholder="Search by key or name"
              autoComplete="off"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
          <div className="plane-list">
            {/* Not `disabled`: the focus would leave the dialog, and Escape would not close it. */}
            {tasks?.map((task) => (
              <button
                key={task.id}
                type="button"
                aria-disabled={isLinking}
                onClick={() => pick(task)}
              >
                <b>{task.key}</b> <span>{task.name}</span> <small>{task.state}</small>
              </button>
            ))}
            {tasks?.length === 0 && <p className="dlg-hint">No task found.</p>}
          </div>
        </>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
