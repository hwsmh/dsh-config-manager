import type { SectionId } from '../../../schema/types.ts';
export type HomeBaseResolution = string | null | undefined;
/** 查一个分区在 home 里的基准目录。 */
export declare function resolveHomeBase(section: SectionId): HomeBaseResolution;
/** `PlanMigrationOptions.homeBaseOf` 的缺省实现。 */
export declare function defaultHomeBaseOf(): (section: SectionId) => HomeBaseResolution;
