import { join } from "node:path";
import { writeFileDurable } from "../files.ts";

export interface FilmInput {
  bug: string;
  bugDir: string;
  recording: string;
  before: string;
  after: string;
}

export interface FilmResult {
  /** What was made: a film, or for now the plan for one. */
  file: string;
  filmed: boolean;
}

/** Films the old and new versions. Prompt 8 replaces the simple one with the browser recording. */
export interface FilmCrew {
  film(input: FilmInput): Promise<FilmResult>;
}

/** Writes down what to film: the recording and the two commits. */
export const simpleFilmCrew: FilmCrew = {
  film: async (input) => {
    const file = join(input.bugDir, "film-plan.json");
    writeFileDurable(file, `${JSON.stringify({ bug: input.bug, recording: input.recording, before: input.before, after: input.after }, null, 2)}\n`);
    return { file, filmed: false };
  },
};
