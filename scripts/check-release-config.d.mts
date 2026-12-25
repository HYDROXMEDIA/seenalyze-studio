/** Why this configuration must not be shipped; empty when it can. */
export function releaseConfigProblems(config: unknown): string[];
/** Throws when the packaged build would ship without a usable configuration. */
export default function checkReleaseConfig(): void;
