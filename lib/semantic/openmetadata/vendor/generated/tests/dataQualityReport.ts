// ─── VENDORED de OpenMetadata 1.13.3-release · Apache-2.0 ───────────────────
// Origen: https://github.com/open-metadata/OpenMetadata/blob/1.13.3-release/openmetadata-ui/src/main/resources/ui/src
// NO EDITAR A MANO: lo regenera scripts/semantic/vendor-openmetadata.sh.
// Para cambiar comportamiento, envuélvelo en lib/semantic/openmetadata/.

/*
 *  Copyright 2026 Collate.
 *  Licensed under the Apache License, Version 2.0 (the "License");
 *  you may not use this file except in compliance with the License.
 *  You may obtain a copy of the License at
 *  http://www.apache.org/licenses/LICENSE-2.0
 *  Unless required by applicable law or agreed to in writing, software
 *  distributed under the License is distributed on an "AS IS" BASIS,
 *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *  See the License for the specific language governing permissions and
 *  limitations under the License.
 */
/**
 * Data Quality report and aggregation model.
 */
export interface DataQualityReport {
    /**
     * Data for the data quality report.
     */
    data: { [key: string]: string }[];
    /**
     * Metadata for the data quality report.
     */
    metadata: DataQualityReportMetadata;
}

/**
 * Metadata for the data quality report.
 *
 * Schema to capture data quality reports and aggregation data.
 */
export interface DataQualityReportMetadata {
    /**
     * Dimensions to capture the data quality report.
     */
    dimensions?: string[];
    /**
     * Keys to identify the data quality report.
     */
    keys?: string[];
    /**
     * Metrics to capture the data quality report.
     */
    metrics?: string[];
    [property: string]: any;
}