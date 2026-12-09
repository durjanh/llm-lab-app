/* The course directory's data lives in courses.json (and how to add a course is in README.md beside it); this file
   gives it types. Every outside course was checked on the provider's own site (or the official platform it runs on)
   on the date in `checked`; levels and summaries are our own reading. */

import data from './courses.json';

export const KINDS = ['company', 'university', 'community', 'lab'] as const;
export const LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
// 'fee not public': a certification whose price the provider does not publish, so it is not counted as free.
// 'varies': a learning site with free and paid courses, so it is not counted as free.
export const COSTS = ['free', 'free to audit', 'paid', 'fee not public', 'varies'] as const;

export type Kind = (typeof KINDS)[number];
export type Level = (typeof LEVELS)[number];
export type Cost = (typeof COSTS)[number];

export interface Course {
  id: string;
  title: string;
  provider: string;
  kind: Kind;
  url: string;
  level: Level;
  cost: Cost;
  format: string;
  topics: string[];
  summary: string;
  lab?: { label: string; path: string }[]; // lab pages that cover the same ground
}

export const CHECKED: string = data.checked;
// JSON has no types of its own; the test checks every value against the lists above and the schema.
export const COURSES = data.courses as Course[];
