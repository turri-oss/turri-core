import { type TurriCore, plannedLoop } from "../chat/index.ts";
import { filesStamp, configFilesOf, projectFilesStamp, projectFiles } from "../project/index.ts";
import { createMementoMapSource, defaultMapFiles } from "../pulses/index.ts";
import type { TurriOptions, TurriEvent } from "./contracts.ts";
import { snapshot } from "./session-events.ts";

/** How often a shown memento map's files are looked at for a change. */
const MAP_EVERY_MS = 1000;

/** How often the project's files are looked at. */
const FILES_EVERY_MS = 1000;

/** One session's map and project watchers. Both stop with the session. */
export function watchProject(
  cwd: string,
  frontend: TurriOptions["frontend"],
  getCore: () => TurriCore,
  emit: (event: TurriEvent) => void,
  closed: AbortSignal,
) {
  const map = createMementoMapSource({ files: () => defaultMapFiles(cwd), plan: () => plannedLoop(getCore().jobs)?.mapPlan() ?? { files: [], codebases: [] } });
  // The memento map, watched while the front end shows it: sent as it changes - its files looked at each second, and the
  // marks laid again as the work moves.
  let mapShown = "";
  let mapSoon: ReturnType<typeof setTimeout> | undefined;
  const sendMap = () => {
    mapSoon = undefined;
    if (closed.aborted) return;
    const pages = map.read();
    const print = JSON.stringify(pages);
    if (print === mapShown) return;
    mapShown = print;
    emit({ type: "map", pages: snapshot(pages) });
  };
  const mapTimer = frontend?.shows?.map === true ? setInterval(sendMap, MAP_EVERY_MS) : undefined;
  mapTimer?.unref();

  // The project's files, looked at each second while a front end is there: a change to the config puts every chat on
  // harness-model again at once - a config that names another model, or one that does not parse, is known before the
  // next message - and, for a front end that lists them (`shows.files`), every change to them is sent as `files`.
  const listsFiles = frontend?.shows?.files === true;
  let configSeen = filesStamp(configFilesOf(cwd));
  let filesSeen = listsFiles ? projectFilesStamp(projectFiles(cwd)) : "";
  const lookAtFiles = () => {
    if (closed.aborted) return;
    const config = filesStamp(configFilesOf(cwd));
    const configChanged = config !== configSeen;
    configSeen = config;
    if (configChanged)
      void getCore()
        .onHarnessModel()
        .catch(() => {});
    if (!listsFiles) return;
    const files = projectFiles(cwd);
    const stamp = projectFilesStamp(files);
    if (stamp === filesSeen && !configChanged) return;
    filesSeen = stamp;
    emit({ type: "files", files: snapshot(files), config: configChanged });
  };
  const filesTimer = frontend !== undefined ? setInterval(lookAtFiles, FILES_EVERY_MS) : undefined;
  filesTimer?.unref();
  /** The work moved: the map, while it is shown, marked again and sent if that changed it - once for a burst of changes. */
  function mapMoved(): void {
    if (frontend?.shows?.map !== true || closed.aborted || mapSoon !== undefined) return;
    map.remark();
    mapSoon = setTimeout(sendMap, 50);
    mapSoon.unref();
  }
  closed.addEventListener(
    "abort",
    () => {
      if (mapTimer !== undefined) clearInterval(mapTimer);
      if (filesTimer !== undefined) clearInterval(filesTimer);
      if (mapSoon !== undefined) clearTimeout(mapSoon);
    },
    { once: true },
  );
  return { map, mapMoved };
}
