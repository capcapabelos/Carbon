/*
 * Launcher propio de Carbon para el conector EDC — Fase 2.
 *
 * Estrategia (mismo patrón que el proxy de transfer-03 en Fase 1):
 *   reutiliza el conector base de los Samples (control plane + data plane + iam.mock
 *   + SeedVaultExtension) y le AÑADE el data plane S3.
 *
 * Se inyecta como subproyecto en el árbol de Samples pineado (ver Dockerfile),
 * por eso puede referenciar el proyecto base y el version catalog `libs`.
 * Todo en EDC 0.17.0 (core y aws comparten versión).
 */
plugins {
    `java-library`
    id("application")
    alias(libs.plugins.shadow)
}

dependencies {
    // Todo el conector base de Fase 1 (control plane, data plane HTTP/signaling,
    // EDR, iam.mock y el SeedVaultExtension que siembra private-key/public-key).
    runtimeOnly(project(":transfer:transfer-00-prerequisites:connector"))

    // NUEVO en Fase 2: data plane S3 (source + sink AmazonS3, endpointOverride → MinIO/R2).
    runtimeOnly(libs.edc.data.plane.aws.s3)

    // NUEVO en Fase 3 (Paso 0): auth por token/api-key para proteger la Management API.
    // Habilita web.http.management.auth.type=tokenbased → el cliente manda header x-api-key.
    // Versión atada al mismo `edc` del catálogo (0.17.0) para no desalinear.
    runtimeOnly("org.eclipse.edc:auth-tokenbased:${libs.versions.edc.get()}")
}

application {
    mainClass.set("org.eclipse.edc.boot.system.runtime.BaseRuntime")
}

var distTar = tasks.getByName("distTar")
var distZip = tasks.getByName("distZip")

tasks.shadowJar {
    mergeServiceFiles()               // imprescindible: EDC carga extensiones por ServiceLoader
    archiveFileName.set("connector.jar")
    dependsOn(distTar, distZip)
    duplicatesStrategy = DuplicatesStrategy.INCLUDE
}
