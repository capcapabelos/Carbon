# Nodos y credenciales pendientes vs. n8n-nodes-base 2.19.0

Documento generado comparando el catálogo de [n8n-nodes-base@2.19.0](https://www.npmjs.com/package/n8n-nodes-base) contra el inventario actual de [lib/nodes/](lib/nodes/) y [lib/nodes/credentials/](lib/nodes/credentials/).
**Solo se listan los elementos que aún NO existen en el proyecto.**

---

## 1. Servicios parcialmente cubiertos (faltan piezas)

Servicios donde ya tenemos el nodo o la credencial principal, pero falta completar variantes / triggers / nodos compañeros.

| Servicio | Falta credencial | Falta nodo |
|---|---|---|
| **AWS** | — | `AwsTextract`, `AwsTranscribe` |
| **Azure Cosmos DB** | — | `AzureCosmosDb` (la credencial `MicrosoftAzureCosmosDbSharedKeyApi` ya existe sin nodo) |
| **Azure Monitor** | — | `AzureMonitor` (la credencial `MicrosoftAzureMonitorOAuth2Api` ya existe sin nodo) |
| **Facebook** | — | `FacebookGraphApi`, `FacebookTrigger`, `FacebookLeadAdsTrigger` (las 3 credenciales ya existen sin nodo) |
| **GitHub** | `GithubOAuth2Api` | `GithubTrigger` |
| **GitLab** | `GitlabOAuth2Api` | `GitlabTrigger` |
| **Google Calendar** | — | `GoogleCalendarTrigger` |
| **Google Sheets** | `GoogleSheetsTriggerOAuth2Api` | — |
| **HTTP Request** | `HttpMultipleHeadersAuth`, `HttpCustomAuth`, `HttpSslAuth` | — |
| **Stripe** | — | `StripeTrigger` |

---

## 2. Servicios completamente nuevos (credenciales + nodos a construir)

### 2.1 CRM, ventas y soporte

| Servicio | Credenciales | Nodos |
|---|---|---|
| ActiveCampaign | `ActiveCampaignApi` | `ActiveCampaign`, `ActiveCampaignTrigger` |
| Affinity | `AffinityApi` | `Affinity`, `AffinityTrigger` |
| AgileCrm | `AgileCrmApi` | `AgileCrm` |
| Copper | `CopperApi` | `Copper`, `CopperTrigger` |
| Drift | `DriftApi`, `DriftOAuth2Api` | `Drift` |
| Freshdesk | `FreshdeskApi` | `Freshdesk` |
| Freshservice | `FreshserviceApi` | `Freshservice` |
| FreshworksCrm | `FreshworksCrmApi` | `FreshworksCrm` |
| HelpScout | `HelpScoutOAuth2Api` | `HelpScout`, `HelpScoutTrigger` |
| HighLevel | `HighLevelApi`, `HighLevelOAuth2Api` | `HighLevel` |
| Intercom | `IntercomApi` | `Intercom` |
| Keap | `KeapOAuth2Api` | `Keap`, `KeapTrigger` |
| MondayCom | `MondayComApi`, `MondayComOAuth2Api` | `MondayCom` |
| MonicaCrm | `MonicaCrmApi` | `MonicaCrm` |
| Odoo | `OdooApi` | `Odoo` |
| Pipedrive | `PipedriveApi`, `PipedriveOAuth2Api` | `Pipedrive`, `PipedriveTrigger` |
| Salesmate | `SalesmateApi` | `Salesmate` |
| ServiceNow | `ServiceNowOAuth2Api`, `ServiceNowBasicApi` | `ServiceNow` |
| Zammad | `ZammadBasicAuthApi`, `ZammadTokenAuthApi` | `Zammad` |
| Zendesk | `ZendeskApi`, `ZendeskOAuth2Api` | `Zendesk`, `ZendeskTrigger` |
| Zoho | `ZohoOAuth2Api` | `ZohoCrm` |

### 2.2 Marketing, email y contactos

| Servicio | Credenciales | Nodos |
|---|---|---|
| Autopilot | `AutopilotApi` | `Autopilot`, `AutopilotTrigger` |
| Brevo (ex Sendinblue) | `BrevoApi` | `Brevo`, `BrevoTrigger` |
| ConvertKit | `ConvertKitApi` | `ConvertKit`, `ConvertKitTrigger` |
| CustomerIo | `CustomerIoApi` | `CustomerIo`, `CustomerIoTrigger` |
| Egoi | `EgoiApi` | `Egoi` |
| Emelia | `EmeliaApi` | `Emelia`, `EmeliaTrigger` |
| GetResponse | `GetResponseApi`, `GetResponseOAuth2Api` | `GetResponse`, `GetResponseTrigger` |
| Gong | `GongApi`, `GongOAuth2Api` | `Gong` |
| Iterable | `IterableApi` | `Iterable` |
| Lemlist | `LemlistApi` | `Lemlist`, `LemlistTrigger` |
| LoneScale | `LoneScaleApi` | `LoneScale`, `LoneScaleTrigger` |
| Mailcheck | `MailcheckApi` | `Mailcheck` |
| MailerLite | `MailerLiteApi` | `MailerLite`, `MailerLiteTrigger` |
| Mailgun | `MailgunApi` | `Mailgun` |
| Mailjet | `MailjetEmailApi`, `MailjetSmsApi` | `Mailjet`, `MailjetTrigger` |
| Mandrill | `MandrillApi` | `Mandrill` |
| Mautic | `MauticApi`, `MauticOAuth2Api` | `Mautic`, `MauticTrigger` |
| Postmark | `PostmarkApi` | `PostmarkTrigger` |
| SendGrid | `SendGridApi` | `SendGrid` |
| Sendy | `SendyApi` | `Sendy` |
| Vero | `VeroApi` | `Vero` |
| Clearbit | `ClearbitApi` | `Clearbit` |
| Dropcontact | `DropcontactApi` | `Dropcontact` |
| Hunter | `HunterApi` | `Hunter` |
| Uplead | `UpleadApi` | `Uplead` |

### 2.3 Calendario, scheduling y time-tracking

| Servicio | Credenciales | Nodos |
|---|---|---|
| AcuityScheduling | `AcuitySchedulingApi`, `AcuitySchedulingOAuth2Api` | `AcuitySchedulingTrigger` |
| Cal | `CalApi` | `CalTrigger` |
| Calendly | `CalendlyApi`, `CalendlyOAuth2Api` | `CalendlyTrigger` |
| Clockify | `ClockifyApi` | `Clockify`, `ClockifyTrigger` |
| Harvest | `HarvestApi`, `HarvestOAuth2Api` | `Harvest` |
| Toggl | `TogglApi` | `TogglTrigger` |
| GoToWebinar | `GoToWebinarOAuth2Api` | `GoToWebinar` |
| Demio | `DemioApi` | `Demio` |

### 2.4 Mensajería y comunicación

| Servicio | Credenciales | Nodos |
|---|---|---|
| Slack | `SlackApi`, `SlackOAuth2Api` | `Slack`, `SlackTrigger` |
| CiscoWebex | `CiscoWebexOAuth2Api` | `CiscoWebex`, `CiscoWebexTrigger` |
| Discourse | `DiscourseApi` | `Discourse` |
| Gotify | `GotifyApi` | `Gotify` |
| LinkedIn | `LinkedInOAuth2Api`, `LinkedInCommunityManagementOAuth2Api` | `LinkedIn` |
| Line | `LineNotifyOAuth2Api` | `Line` |
| Matrix | `MatrixApi` | `Matrix` |
| Mattermost | `MattermostApi` | `Mattermost` |
| MessageBird | `MessageBirdApi` | `MessageBird` |
| Mocean | `MoceanApi` | `Mocean` |
| Msg91 | `Msg91Api` | `Msg91` |
| Plivo | `PlivoApi` | `Plivo` |
| Pushbullet | `PushbulletOAuth2Api` | `Pushbullet` |
| Pushcut | `PushcutApi` | `Pushcut`, `PushcutTrigger` |
| Pushover | `PushoverApi` | `Pushover` |
| Rocketchat | `RocketchatApi` | `Rocketchat` |
| Sms77 | `Sms77Api` | `Sms77` |
| Signl4 | `Signl4Api` | `Signl4` |
| Twake | `TwakeCloudApi`, `TwakeServerApi` | `Twake` |
| Twilio | `TwilioApi` | `Twilio`, `TwilioTrigger` |
| Twist | `TwistOAuth2Api` | `Twist` |
| Twitter | `TwitterOAuth1Api`, `TwitterOAuth2Api` | `Twitter` |
| Vonage | `VonageApi` | `Vonage` |
| Zoom | `ZoomApi`, `ZoomOAuth2Api` | `Zoom` |
| Zulip | `ZulipApi` | `Zulip` |

### 2.5 Project management, tareas y formularios

| Servicio | Credenciales | Nodos |
|---|---|---|
| Asana | `AsanaApi`, `AsanaOAuth2Api` | `Asana`, `AsanaTrigger` |
| ClickUp | `ClickUpApi`, `ClickUpOAuth2Api` | `ClickUp`, `ClickUpTrigger` |
| Notion | `NotionApi`, `NotionOAuth2Api` | `Notion`, `NotionTrigger` |
| Taiga | `TaigaApi` | `Taiga`, `TaigaTrigger` |
| Todoist | `TodoistApi`, `TodoistOAuth2Api` | `Todoist` |
| Trello | `TrelloApi` | `Trello`, `TrelloTrigger` |
| Wekan | `WekanApi` | `Wekan` |
| FormIo | `FormIoApi` | `FormIoTrigger` |
| Formstack | `FormstackApi`, `FormstackOAuth2Api` | `FormstackTrigger` |
| JotForm | `JotFormApi` | `JotFormTrigger` |
| KoBoToolbox | `KoBoToolboxApi` | `KoBoToolbox`, `KoBoToolboxTrigger` |
| SurveyMonkey | `SurveyMonkeyApi`, `SurveyMonkeyOAuth2Api` | `SurveyMonkeyTrigger` |
| Typeform | `TypeformApi`, `TypeformOAuth2Api` | `TypeformTrigger` |
| Wufoo | `WufooApi` | `WufooTrigger` |

### 2.6 E-commerce, pagos y facturación

| Servicio | Credenciales | Nodos |
|---|---|---|
| Chargebee | `ChargebeeApi` | `Chargebee`, `ChargebeeTrigger` |
| InvoiceNinja | `InvoiceNinjaApi` | `InvoiceNinja`, `InvoiceNinjaTrigger` |
| Magento2 | `Magento2Api` | `Magento2` |
| Paddle | `PaddleApi` | `Paddle` |
| PayPal | `PayPalApi` | `PayPal`, `PayPalTrigger` |
| ProfitWell | `ProfitWellApi` | `ProfitWell` |
| Wise | `WiseApi` | `Wise`, `WiseTrigger` |
| Xero | `XeroOAuth2Api` | `Xero` |
| Wordpress | `WordpressApi`, `WordpressOAuth2Api` | `Wordpress` |
| Tapfiliate | `TapfiliateApi` | `Tapfiliate` |
| UnleashedSoftware | `UnleashedSoftwareApi` | `UnleashedSoftware` |
| ERPNext | `ERPNextApi` | `ERPNext` |

### 2.7 CMS, contenido y "no-code"

| Servicio | Credenciales | Nodos |
|---|---|---|
| Adalo | `AdaloApi` | `Adalo` |
| Bannerbear | `BannerbearApi` | `Bannerbear` |
| Baserow | `BaserowApi`, `BaserowTokenApi` | `Baserow` |
| Bubble | `BubbleApi` | `Bubble` |
| Coda | `CodaApi` | `Coda` |
| Cockpit | `CockpitApi` | `Cockpit` |
| Contentful | `ContentfulApi` | `Contentful` |
| Ghost | `GhostAdminApi`, `GhostContentApi` | `Ghost` |
| Grist | `GristApi` | `Grist` |
| NocoDB | `NocoDb`, `NocoDbApiToken` | `NocoDB` |
| SeaTable | `SeaTableApi` | `SeaTable`, `SeaTableTrigger` |
| Stackby | `StackbyApi` | `Stackby` |
| Storyblok | `StoryblokContentApi`, `StoryblokManagementApi` | `Storyblok` |
| Strapi | `StrapiApi`, `StrapiTokenApi` | `Strapi` |
| Webflow | `WebflowApi`, `WebflowOAuth2Api` | `Webflow`, `WebflowTrigger` |
| Medium | `MediumApi`, `MediumOAuth2Api` | `Medium` |
| Workable (HR) | `WorkableApi` | `WorkableTrigger` |
| BambooHr (HR) | `BambooHrApi` | `BambooHr` |

### 2.8 Bases de datos y data

| Servicio | Credenciales | Nodos |
|---|---|---|
| CrateDb | `CrateDb` | `CrateDb` |
| Databricks | `DatabricksApi`, `DatabricksOAuth2Api` | `Databricks` |
| Elasticsearch | `ElasticsearchApi` | `Elasticsearch` |
| ElasticSecurity | `ElasticSecurityApi` | `ElasticSecurity` |
| FileMaker | `FileMaker` | `FileMaker` |
| Metabase | `MetabaseApi` | `Metabase` |
| QuestDb | `QuestDb` | `QuestDb` |
| QuickBase | `QuickBaseApi` | `QuickBase` |
| Snowflake | `Snowflake` | `Snowflake` |
| TimescaleDb | `TimescaleDb` | `TimescaleDb` |
| Vertica | `VerticaApi` | — (solo credencial) |

### 2.9 Cloud / Storage / Google Workspace

| Servicio | Credenciales | Nodos |
|---|---|---|
| Box | `BoxOAuth2Api` | `Box`, `BoxTrigger` |
| Cloudflare | `CloudflareApi` | `Cloudflare` |
| NextCloud | `NextCloudApi`, `NextCloudOAuth2Api` | `NextCloud` |
| Netlify | `NetlifyApi` | `Netlify`, `NetlifyTrigger` |
| S3 (genérico, no AWS) | — (`S3` ya existe) | `S3` |
| Google Ads | `GoogleAdsOAuth2Api` | `GoogleAds` |
| Google Analytics | `GoogleAnalyticsOAuth2Api` | `GoogleAnalytics` |
| Google Books | `GoogleBooksOAuth2Api` | `GoogleBooks` |
| Google Business Profile | `GoogleBusinessProfileOAuth2Api` | `GoogleBusinessProfile`, `GoogleBusinessProfileTrigger` |
| Google Chat | `GoogleChatOAuth2Api` | `GoogleChat` |
| Google Cloud Natural Language | `GoogleCloudNaturalLanguageOAuth2Api` | `GoogleCloudNaturalLanguage` |
| Google Cloud Storage | `GoogleCloudStorageOAuth2Api` | `GoogleCloudStorage` |
| Google Contacts | `GoogleContactsOAuth2Api` | `GoogleContacts` |
| Google Docs | `GoogleDocsOAuth2Api` | `GoogleDocs` |
| Google Drive | `GoogleDriveOAuth2Api` | `GoogleDrive`, `GoogleDriveTrigger` |
| Google Firebase Firestore | `GoogleFirebaseCloudFirestoreOAuth2Api` | `GoogleFirebaseCloudFirestore` |
| Google Firebase RTDB | `GoogleFirebaseRealtimeDatabaseOAuth2Api` | `GoogleFirebaseRealtimeDatabase` |
| Gmail | `GmailOAuth2Api` | `Gmail`, `GmailTrigger` |
| Google Workspace Admin | `GSuiteAdminOAuth2Api` | `GSuiteAdmin` |
| Google Perspective | `GooglePerspectiveOAuth2Api` | `GooglePerspective` |
| Google Slides | `GoogleSlidesOAuth2Api` | `GoogleSlides` |
| Google Tasks | `GoogleTasksOAuth2Api` | `GoogleTasks` |
| Google Translate | `GoogleTranslateOAuth2Api` | `GoogleTranslate` |
| Google API genérica | `GoogleApi`, `GoogleOAuth2Api` | — |

### 2.10 DevOps, observabilidad y CI

| Servicio | Credenciales | Nodos |
|---|---|---|
| Bitbucket | `BitbucketApi`, `BitbucketAccessTokenApi` | `BitbucketTrigger` |
| CircleCi | `CircleCiApi` | `CircleCi` |
| TravisCi | `TravisCiApi` | `TravisCi` |
| Jenkins | `JenkinsApi` | `Jenkins` |
| Datadog | `DatadogApi` | — (solo credencial) |
| Dynatrace | `DynatraceApi` | — (solo credencial) |
| Grafana | `GrafanaApi` | `Grafana` |
| Kibana | `KibanaApi` | — (solo credencial) |
| PagerDuty | `PagerDutyApi`, `PagerDutyOAuth2Api` | `PagerDuty` |
| Rundeck | `RundeckApi` | `Rundeck` |
| SentryIo | `SentryIoApi`, `SentryIoOAuth2Api`, `SentryIoServerApi` | `SentryIo` |
| Splunk | `SplunkApi` | `Splunk` |
| UptimeRobot | `UptimeRobotApi` | `UptimeRobot` |
| Zabbix | `ZabbixApi` | — (solo credencial) |
| TheHive | `TheHiveApi` | `TheHive`, `TheHiveTrigger` |
| TheHiveProject | `TheHiveProjectApi` | `TheHiveProject`, `TheHiveProjectTrigger` |
| SyncroMSP | `SyncroMspApi` | `SyncroMsp` |

### 2.11 Seguridad / threat intel

| Servicio | Credenciales | Nodos |
|---|---|---|
| AlienVault | `AlienVaultApi` | — |
| Auth0 | `Auth0ManagementApi` | — |
| Bitwarden | `BitwardenApi` | `Bitwarden` |
| CarbonBlack | `CarbonBlackApi` | — |
| Cisco Meraki | `CiscoMerakiApi` | — |
| Cisco Secure Endpoint | `CiscoSecureEndpointApi` | — |
| Cisco Umbrella | `CiscoUmbrellaApi` | — |
| CrowdStrike | `CrowdStrikeOAuth2Api` | — |
| DfirIris | `DfirIrisApi` | — |
| F5 BigIp | `F5BigIpApi` | — |
| Filescan | `FilescanApi` | — |
| FortiGate | `FortiGateApi` | — |
| HaloPSA | `HaloPSAApi` | `HaloPSA` |
| HomeAssistant | `HomeAssistantApi` | `HomeAssistant` |
| HybridAnalysis | `HybridAnalysisApi` | — |
| ImpervaWaf | `ImpervaWafApi` | — |
| Malcore | `MalcoreApi` | — |
| Misp | `MispApi` | `Misp` |
| Mist | `MistApi` | — |
| Netscaler ADC | `NetscalerAdcApi` | `NetscalerAdc` |
| Okta | `OktaApi` | `Okta` |
| OpenCTI | `OpenCTIApi` | — |
| QRadar | `QRadarApi` | — |
| Qualys | `QualysApi` | — |
| Rapid7 InsightVM | `Rapid7InsightVmApi` | — |
| RecordedFuture | `RecordedFutureApi` | — |
| Sekoia | `SekoiaApi` | — |
| SecurityScorecard | `SecurityScorecardApi` | `SecurityScorecard` |
| Shuffler | `ShufflerApi` | — |
| SolarWinds IPAM | `SolarWindsIpamApi` | — |
| SolarWinds Observability | `SolarWindsObservabilityApi` | — |
| Sysdig | `SysdigApi` | — |
| Trellix EPO | `TrellixEpoApi` | — |
| UrlScanIo | `UrlScanIoApi` | `UrlScanIo` |
| Venafi TLS Protect Cloud | `VenafiTlsProtectCloudApi` | `VenafiTlsProtectCloud`, `VenafiTlsProtectCloudTrigger` |
| Venafi TLS Protect Datacenter | `VenafiTlsProtectDatacenterApi` | `VenafiTlsProtectDatacenter` |
| VirusTotal | `VirusTotalApi` | — |
| Zscaler ZIA | `ZscalerZiaApi` | — |

### 2.12 IA / ML / NLP

| Servicio | Credenciales | Nodos |
|---|---|---|
| OpenAi | `OpenAiApi` | `OpenAi` |
| Perplexity | `PerplexityApi` | `Perplexity` |
| MistralAI | — (sin credencial declarada) | `MistralAi` |
| JinaAi | `JinaAiApi` | `JinaAi` |
| DeepL | `DeepLApi` | `DeepL` |
| LingvaNex | `LingvaNexApi` | `LingvaNex` |
| HumanticAi | `HumanticAiApi` | `HumanticAi` |
| Airtop | `AirtopApi` | `Airtop` |
| Mindee | `MindeeInvoiceApi`, `MindeeReceiptApi` | `Mindee` |

### 2.13 Transporte, IoT y protocolos

| Servicio | Credenciales | Nodos |
|---|---|---|
| Amqp | `Amqp` | `Amqp`, `AmqpTrigger` |
| RabbitMQ | `RabbitMQ` | `RabbitMQ`, `RabbitMQTrigger` |
| Mqtt | `Mqtt` | `Mqtt`, `MqttTrigger` |
| Imap | `Imap` | — (cubre `EmailReadImap`) |
| Smtp | `Smtp` | — (cubre `EmailSend`) |
| Ldap | `Ldap` | `Ldap` |
| Ftp | `Ftp` | `Ftp` |
| Sftp | `Sftp` | — (parte de `Ssh`) |
| Ssh | `SshPassword`, `SshPrivateKey` | `Ssh` |
| PhilipsHue (IoT) | `PhilipsHueOAuth2Api` | `PhilipsHue` |
| Onfleet (logística) | `OnfleetApi` | `Onfleet`, `OnfleetTrigger` |
| Dhl | `DhlApi` | `Dhl` |
| Nasa | `NasaApi` | `Nasa` |

### 2.14 Auth genérico, OAuth y crypto

| Credenciales | Nodos |
|---|---|
| `OAuth1Api`, `OAuth2Api` | — |
| `TotpApi` | `Totp` |
| `Crypto` | `Crypto` |
| (sin credencial) | `Jwt` |

### 2.15 Otras integraciones SaaS

| Servicio | Credenciales | Nodos |
|---|---|---|
| ActionNetwork | `ActionNetworkApi` | `ActionNetwork` |
| ApiTemplateIo | `ApiTemplateIoApi` | `ApiTemplateIo` |
| Beeminder | `BeeminderApi`, `BeeminderOAuth2Api` | `Beeminder` |
| Bitly | `BitlyApi`, `BitlyOAuth2Api` | `Bitly` |
| Brandfetch | `BrandfetchApi` | `Brandfetch` |
| ConvertApi | `ConvertApi` | — |
| Currents | `CurrentsApi` | `Currents`, `CurrentsTrigger` |
| Disqus | `DisqusApi` | `Disqus` |
| Eventbrite | `EventbriteApi`, `EventbriteOAuth2Api` | `EventbriteTrigger` |
| Figma | `FigmaApi` | `FigmaTrigger` |
| Flow | `FlowApi` | `Flow`, `FlowTrigger` |
| Gumroad | `GumroadApi` | `GumroadTrigger` |
| Marketstack | `MarketstackApi` | `Marketstack` |
| Miro | `MiroOAuth2Api` | — |
| OneSimpleApi | `OneSimpleApi` | `OneSimpleApi` |
| OpenWeatherMap | `OpenWeatherMapApi` | `OpenWeatherMap` |
| Orbit | `OrbitApi` | `Orbit` |
| Oura | `OuraApi` | `Oura` |
| Peekalink | `PeekalinkApi` | `Peekalink` |
| Phantombuster | `PhantombusterApi` | `Phantombuster` |
| PostHog | `PostHogApi` | `PostHog` |
| Raindrop | `RaindropOAuth2Api` | `Raindrop` |
| Reddit | `RedditOAuth2Api` | `Reddit` |
| Segment | `SegmentApi` | `Segment` |
| Spotify | `SpotifyOAuth2Api` | `Spotify` |
| Strava | `StravaOAuth2Api` | `Strava`, `StravaTrigger` |
| UProc | `UProcApi` | `UProc` |
| Yourls | `YourlsApi` | `Yourls` |

---

## 3. Nodos utilitarios / core de n8n no presentes

Nodos sin credencial externa que cubren transformación, control de flujo, archivos y utilidades del runtime.

### 3.1 Control de flujo y triggers internos

| Nodo |
|---|
| `If` |
| `Switch` |
| `Filter` |
| `Merge` |
| `Wait` |
| `Interval` |
| `NoOp` |
| `StopAndError` |
| `ErrorTrigger` |
| `LocalFileTrigger` |
| `SseTrigger` |
| `N8nTrigger` |
| `DynamicCredentialCheck` |
| `RespondToWebhook` |
| `ExecuteCommand` |
| `ExecuteWorkflow`, `ExecuteWorkflowTrigger` |
| `ExecutionData` |
| `Simulate`, `SimulateTrigger` |
| `Evaluation`, `EvaluationTrigger` (`.ee`) |
| `E2eTest` |
| `DebugHelper` |
| `StickyNote` |
| `TimeSaved` |
| `PostBin` |
| `N8nTrainingCustomerDatastore`, `N8nTrainingCustomerMessenger` |

### 3.2 Transformación de datos

| Nodo |
|---|
| `Aggregate` |
| `Limit` |
| `RemoveDuplicates` |
| `SplitOut` |
| `Sort` |
| `Summarize` |
| `SplitInBatches` |
| `RenameKeys` |
| `ItemLists` |
| `CompareDatasets` |
| `DataTable` |
| `AiTransform` |
| `MoveBinaryData` |
| `DateTime` |

### 3.3 Archivos / formatos

| Nodo |
|---|
| `ReadWriteFile` |
| `ConvertToFile` |
| `ExtractFromFile` |
| `ReadBinaryFile`, `ReadBinaryFiles` |
| `WriteBinaryFile` |
| `SpreadsheetFile` |
| `ReadPDF` |
| `EditImage` |
| `Compression` |
| `ICalendar` |
| `Markdown` |
| `Html`, `HtmlExtract` |
| `Xml` |
| `GraphQL` |

### 3.4 Email integrado

| Nodo |
|---|
| `EmailReadImap` |
| `EmailSend` |

### 3.5 Forms nativos

| Nodo |
|---|
| `Form` |
| `FormTrigger` |

### 3.6 Otros utilitarios sueltos

| Nodo |
|---|
| `HackerNews` |
| `CoinGecko` |
| `OpenThesaurus` |
| `RssFeedRead`, `RssFeedReadTrigger` |
| `QuickChart` |

---

## 4. Conteo final

| Categoría | Cantidad pendiente |
|---|---|
| Credenciales nuevas a implementar | **~310** (de 392 listadas en n8n) |
| Nodos nuevos a implementar | **~330** (de 438 listados en n8n) |
| Servicios parcialmente cubiertos (ver §1) | 10 |
| Servicios completamente nuevos (§2) | ~140 |
| Nodos utilitarios core sin credencial (§3) | ~70 |

**Inventario actual del proyecto** (referencia):
- 91 nodos (`*.node.ts`) en [lib/nodes/](lib/nodes/)
- 76 credenciales (`*.credentials.ts`) en [lib/nodes/credentials/](lib/nodes/credentials/) — 73 registradas + 3 Facebook huérfanas

> Notas:
> - Los nodos `Insuite/*`, `Cortex`, `LangChainCode` son internos del proyecto y no aparecen en n8n-nodes-base.
> - La credencial `S3` ya existe pero **no hay nodo `S3` genérico** (solo `AwsS3`); n8n distingue ambos para soportar endpoints S3-compatibles (MinIO, R2, Wasabi).
> - Las credenciales de Facebook existen pero **no hay nodos** Facebook todavía (3 huérfanas conocidas).
