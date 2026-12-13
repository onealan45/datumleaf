export function planStudioFeatureRebuild(activeFeatureDescriptors: unknown, priorCheckpointDescriptors?: unknown): StudioFeatureRebuildPlan;
export class StudioFeatureRebuildPlanError extends Error {
    constructor(message: string);
    code: string;
}
export type StudioActiveFeatureDescriptor = {
    featureId: string;
    signature: string;
};
export type StudioFeatureCheckpointDescriptor = {
    featureId: string;
    signature: string;
    [key: string]: unknown;
};
export type StudioFeatureRebuildPlan = {
    reusablePrefixLength: number;
    restoreCheckpoint: StudioFeatureCheckpointDescriptor | null;
    reusedFeatureIds: string[];
    evaluatedFeatureIds: string[];
};
