import { sha256Hex } from "../shared/crypto";

export const PUBLIC_DEFAULT_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
export const DEMO_ADMIN_USER_ID = "00000000-0000-4000-8000-000000000101";
export const DEMO_DRAFTER_USER_ID = "00000000-0000-4000-8000-000000000102";

export async function deterministicId(workspaceId: string, templateKey: string): Promise<string> {
    const hex = await sha256Hex(`${workspaceId}:${templateKey}`);

    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export type SampleCorpusIds = {
    docNd100: string;
    docNd123: string;
    docNd168: string;
    docTt73: string;
    docDraft2026: string;
    provNd100Art5: string;
    provNd100Art5Cl5: string;
    provNd123Art2: string;
    provNd123Art2Cl34: string;
    provNd168Art6: string;
    provNd168Art6Cl7: string;
    provNd168Art6Cl9: string;
    provNd168Art7: string;
    provNd168Art7Cl7: string;
    provTt73Art4: string;
    provDraftArt1: string;
    provDraftArt1Cl1: string;
    provDraftArt2: string;
    violationRedLight: string;
    lineageCar: string;
    lineageBike: string;
    ruleCar2019: string;
    ruleCar2021: string;
    ruleCar2025: string;
    ruleBike2019: string;
    ruleBike2025: string;
};

export async function buildSampleCorpusIds(workspaceId: string): Promise<SampleCorpusIds> {
    const keys = [
        "doc-nd100",
        "doc-nd123",
        "doc-nd168",
        "doc-tt73",
        "doc-draft2026",
        "prov-nd100-a5",
        "prov-nd100-a5-c5",
        "prov-nd123-a2",
        "prov-nd123-a2-c34",
        "prov-nd168-a6",
        "prov-nd168-a6-c7",
        "prov-nd168-a6-c9",
        "prov-nd168-a7",
        "prov-nd168-a7-c7",
        "prov-tt73-a4",
        "prov-draft-a1",
        "prov-draft-a1-c1",
        "prov-draft-a2",
        "viol-red-light",
        "lin-red-light-car",
        "lin-red-light-bike",
        "rule-car-2019",
        "rule-car-2021",
        "rule-car-2025",
        "rule-bike-2019",
        "rule-bike-2025",
    ] as const;

    const ids = await Promise.all(keys.map((key) => deterministicId(workspaceId, key)));

    return {
        docNd100: ids[0],
        docNd123: ids[1],
        docNd168: ids[2],
        docTt73: ids[3],
        docDraft2026: ids[4],
        provNd100Art5: ids[5],
        provNd100Art5Cl5: ids[6],
        provNd123Art2: ids[7],
        provNd123Art2Cl34: ids[8],
        provNd168Art6: ids[9],
        provNd168Art6Cl7: ids[10],
        provNd168Art6Cl9: ids[11],
        provNd168Art7: ids[12],
        provNd168Art7Cl7: ids[13],
        provTt73Art4: ids[14],
        provDraftArt1: ids[15],
        provDraftArt1Cl1: ids[16],
        provDraftArt2: ids[17],
        violationRedLight: ids[18],
        lineageCar: ids[19],
        lineageBike: ids[20],
        ruleCar2019: ids[21],
        ruleCar2021: ids[22],
        ruleCar2025: ids[23],
        ruleBike2019: ids[24],
        ruleBike2025: ids[25],
    };
}
