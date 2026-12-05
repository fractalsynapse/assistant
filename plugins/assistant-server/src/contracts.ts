import { z } from 'zod';
import { defaultPersona, defaultWatchMinutes, voices } from '../../voice/src/preferences.js';

export const identity = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const settings = z.strictObject({
  revision, persona: z.string().max(500), voice: z.enum(voices),
  watchMinutes: z.number().int().min(1).max(60), memoryEnabled: z.boolean(),
});
export type Profile = z.infer<typeof settings>;
export const defaults: Profile = {
  revision: 0, persona: defaultPersona, voice: 'default', watchMinutes: defaultWatchMinutes, memoryEnabled: true,
};

export const signIn = z.strictObject({ device: z.string().trim().min(1).max(80), passcode: z.string().min(1).max(256) });
export const selection = z.strictObject({ id: identity });
export const connection = z.strictObject({ url: z.string().max(2048), token: z.string().max(4096), instructions: z.string().max(2000) });
export const registration = z.strictObject({ name: z.string().trim().min(1).max(80), version: z.string().trim().min(1).max(80) });
export const task = z.strictObject({
  id: identity, revision, title: z.string().trim().min(1).max(160),
  status: z.enum(['queued', 'running', 'waiting', 'completed', 'failed', 'interrupted']),
  question: z.strictObject({ id: identity, text: z.string().trim().min(1).max(1000) }).optional(),
  result: z.string().max(1000).optional(),
}).refine(({ status, question }) => (status === 'waiting') === Boolean(question));
export const providerEvent = z.strictObject({ id: identity, task });
export type ProviderEvent = z.infer<typeof providerEvent>;
export type Registration = z.infer<typeof registration>;
export type Task = z.infer<typeof task>;
export const submission = z.strictObject({ id: identity, text: z.string().trim().min(1).max(4000) });
export const questionRef = z.strictObject({ taskId: identity, questionId: identity, revision });
export const answer = questionRef.extend({ id: identity, text: z.string().trim().min(1).max(1500) });
export const work = z.array(z.strictObject({ task, text: submission.shape.text, answer: answer.optional() }));
export type Submission = z.infer<typeof submission>;
export type Answer = z.infer<typeof answer>;
export type Work = z.infer<typeof work>[number];
export const snapshotSchema = z.object({
  profile: settings, cursor: revision, sessionId: identity,
  voiceAvailable: z.boolean(), assignedTaskIds: z.array(identity),
  mobileVoice: z.boolean().optional(), speechTargets: z.record(identity, identity).optional(),
  devices: z.array(z.object({ id: identity, name: z.string() })),
  providers: z.array(z.object({ id: identity, name: z.string(), version: z.string(), status: z.enum(['online', 'offline', 'revoked']).optional() })),
  tasks: z.array(task),
  connections: z.array(z.object({ id: identity, url: z.string(), instructions: z.string(),
    status: z.enum(['unchecked', 'available', 'unavailable']), toolCount: z.number().int().nonnegative().optional() })),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

export const voiceOffer = z.strictObject({
  sdp: z.string().min(1).max(14000),
  mode: z.enum(['talk', 'answer', 'announce']),
  question: questionRef.optional(),
  notice: z.strictObject({ taskId: identity, revision }).optional(),
});
export const voiceAnswer = z.strictObject({ id: identity, sdp: z.string() });
export type VoiceOffer = z.infer<typeof voiceOffer>;
export const voiceOutcome = z.strictObject({ outcome: z.enum(['conversation', 'queued', 'answered', 'empty']) });
export const recordedVoice = z.strictObject({
  id: identity,
  format: z.enum(['webm', 'ogg', 'mp4']),
  audio: z.string().min(4).max(320_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
export const spokenReply = questionRef.extend({ ...recordedVoice.shape, playHere: z.boolean().optional() });
export const voiceNotice = z.strictObject({ taskId: identity, revision });
export const renderedSpeech = z.strictObject({ text: z.string(), audio: z.string() });
export const mobileTurn = z.strictObject({
  outcome: z.enum(['empty', 'conversation', 'queued']), heard: z.string().optional(),
  text: z.string().optional(), audio: z.string().optional(),
});
export type VoiceNotice = z.infer<typeof voiceNotice>;
export type RecordedVoice = z.infer<typeof recordedVoice>;
export type SpokenReply = z.infer<typeof spokenReply>;
