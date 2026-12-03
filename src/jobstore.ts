// Job store — JSON file persistence for SAKSI jobs. Written 2026-12-03.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Job } from "./types";

const DATA_DIR = join(__dirname, "..", "data");
const STORE_PATH = join(DATA_DIR, "jobs.json");

function loadAll(): Job[] {
  try {
    if (!existsSync(STORE_PATH)) return [];
    return JSON.parse(readFileSync(STORE_PATH, "utf8")) as Job[];
  } catch {
    return [];
  }
}

function saveAll(jobs: Job[]): void {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(STORE_PATH, JSON.stringify(jobs, null, 2), "utf8");
}

export function saveJob(job: Job): void {
  const jobs = loadAll();
  const i = jobs.findIndex((j) => j.id === job.id);
  if (i >= 0) jobs[i] = job;
  else jobs.unshift(job);
  saveAll(jobs.slice(0, 100));
}

export function getJob(id: string): Job | undefined {
  return loadAll().find((j) => j.id === id);
}

export function listJobs(): Job[] {
  return loadAll();
}
