#include <Arduino.h>
#include <WiFi.h>
#include <LittleFS.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>
#include <ConectividadeESP32.h>
#include <time.h>

//*==================== PINOS E CONSTANTES DE HARDWARE ===========================
#define DHTPIN 15
#define DHTTYPE DHT22
#define MQ2_PIN 4      // Canal ADC1 no ESP32-S3 (funciona junto com Wi-Fi)
#define LED_GAS 10     // LED indicador de gás
#define LED_TEMP 11    // LED indicador de temperatura
#define BOTAO_ALARME 6 // Botão físico para silenciar alerta sonoro/visual
#define BUZZER 18      // Buzzer passivo (tone/noTone)

#define I2C_SDA 8 // SDA do LCD 20x4 no ESP32-S3
#define I2C_SCL 9 // SCL do LCD 20x4 no ESP32-S3

const int PINO_BOOT = 0; // Botão BOOT da placa (segurar 3s abre portal Wi-Fi)
const uint32_t TEMPO_BOTAO_ABRIR_PORTAL_MS = 3000;

const int LIMITE_GAS_PCT = 40;   // Dispara alerta a partir de 40% acima da base em ar limpo
const int MARGEM_RUIDO_GAS = 30; // Banda morta para evitar oscilação de ruído do ADC
const float LIMITE_TEMP = 30.0f;

const unsigned long TEMPO_AQUECIMENTO_MQ2_MS = 20000;
const unsigned long INTERVALO_LEITURA_MS = 2000;
const unsigned long INTERVALO_ENVIO_MS = 5000;
const unsigned long INTERVALO_API_MS = 600000; // 10 minutos
const unsigned long INTERVALO_PISCAR_MS = 500;
const unsigned long TEMPO_DEBOUNCE_MS = 50;

//*==================== OPEN METEO (HTTP LEVE PARA NAO CONFLITAR COM TLS) ========
const char *enderecoApiTempo =
    "http://api.open-meteo.com/v1/forecast?latitude=-23.623&longitude=-46.551"
    "&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,"
    "precipitation,rain,weather_code,wind_speed_10m,pressure_msl&timezone=America/Sao_Paulo";

//*==================== PORTAL CATIVO ============================================
#define NOME_PORTAL "Portal_techguard_esp32"
#define SENHA_PORTAL nullptr

const uint8_t QNT_FALHAS_ABRIR_PORTAL = 3;
const uint32_t TEMPO_PORTAL_SEG = 120;

//*==================== MQTT / AWS IOT CORE ======================================
#define BROKER "a17l8apwlo9cny-ats.iot.us-east-1.amazonaws.com"
#define PORTA_BROKER 8883
#define CLIENT_ID "techguard_esp32"

#define CERT_CA "/certs/ca.crt"
#define CERT_DISPOSITIVO "/certs/dispositivo.crt"
#define CERT_CHAVE "/certs/private.key"

#define BASE_TOPICO "senai134/techguard_esp32"

const char *TOPICO_PUB[] = {
    BASE_TOPICO "/telemetria",
    BASE_TOPICO "/resposta"};

const char *TOPICO_SUB[] = {
    BASE_TOPICO "/comando"};

ConfigTopicos topicos = {TOPICO_PUB, 2, TOPICO_SUB, 1};

//*==================== OBJETOS ==================================================
LiquidCrystal_I2C lcd27(0x27, 20, 4);
LiquidCrystal_I2C lcd3F(0x3F, 20, 4);
LiquidCrystal_I2C *lcd = &lcd27;
DHT dht(DHTPIN, DHTTYPE);

//*==================== PROTÓTIPOS ===============================================
void imprimirLinhaLCD(uint8_t linhaIdx, const char *texto);
bool verificarCertificados();
void calibrarMQ2();
String pedirParaApi();
void consultarClima();
void iniciarConexao();
void aoSalvarPortal(const String &ssid);
void aoConectarWifi();
void aoDesconectarWifi();
void aoConectarMQTT();
void aoDesconectarMQTT();
void aoReceberMensagemMQTT(const char *topico, const String &mensagem);
void verificarBotaoPortal();
void enviarTelemetria();
void lerSensores();
void controlarAlarme();
void atualizarLCD();

//*==================== VARIÁVEIS GLOBAIS ========================================
float tempIn = 0.0f;
float umidadeIn = 0.0f;
int valorGas = 0;
int gasBase = 0;
int gasPct = 0;

float tempExtApi = 0.0f;
int umidadeExtApi = 0;

bool leituraDhtOk = false;
bool dadosClimaDisponiveis = false;
bool precisaConsultarClima = false;
bool alertaGas = false;
bool wifiOk = false;
bool awsOk = false;
bool certsOk = false;

unsigned long ultimaLeitura = 0;
unsigned long ultimoEnvio_ms = 0;
unsigned long ultimaConsultaApi = 0;
unsigned long ultimaTroca = 0;
unsigned long ultimaAtualizacaoLCD = 0;
bool statusDaTela = false;

//*==================== VARIÁVEIS DO ALARME ======================================
bool silenciadoTemp = false;
bool silenciadoGas = false;
bool estadoPisca = false;

unsigned long tempoPiscar = 0;

bool leituraBotaoAnterior = HIGH;
bool botaoEstavel = HIGH;
unsigned long tempoMudancaBotao = 0;

//*==================== SETUP ====================================================
void setup()
{
  Serial.begin(115200);
  delay(500);

  // Inicializa I2C nos pinos do ESP32-S3 a 50 kHz (estabilidade do LCD)
  Wire.begin(I2C_SDA, I2C_SCL);
  Wire.setClock(50000);

  // Detecta automaticamente se o módulo I2C do LCD é 0x27 ou 0x3F
  uint8_t enderecoLCD = 0x27;
  Wire.beginTransmission(0x3F);
  if (Wire.endTransmission() == 0)
  {
    enderecoLCD = 0x3F;
    lcd = &lcd3F;
  }
  else
  {
    Wire.beginTransmission(0x27);
    if (Wire.endTransmission() != 0)
    {
      Serial.println("[ERRO I2C] LCD nao encontrado em 0x27 nem 0x3F! Confira SDA=GPIO8, SCL=GPIO9 e VCC=5V.");
    }
  }
  Serial.printf("[I2C] LCD iniciado no endereco 0x%02X\n", enderecoLCD);

  lcd->init();
  // Reaplica os pinos 8 e 9 caso lcd->init() tenha chamado Wire.begin() padrão internamente
  Wire.begin(I2C_SDA, I2C_SCL);
  Wire.setClock(50000);
  lcd->backlight();
  lcd->clear();

  imprimirLinhaLCD(0, "techguard_esp32");
  imprimirLinhaLCD(1, "Iniciando...");
  imprimirLinhaLCD(2, "");
  imprimirLinhaLCD(3, "TechGuard | AWS IoT");

  pinMode(PINO_BOOT, INPUT_PULLUP);
  pinMode(MQ2_PIN, INPUT);
  pinMode(LED_GAS, OUTPUT);
  pinMode(LED_TEMP, OUTPUT);
  pinMode(BUZZER, OUTPUT);
  pinMode(BOTAO_ALARME, INPUT_PULLUP);

  // Configura ADC do ESP32-S3 para leitura completa de 0 a 3,3 V (0 a 4095)
  analogReadResolution(12);
  analogSetPinAttenuation(MQ2_PIN, ADC_11db);

  digitalWrite(LED_GAS, LOW);
  digitalWrite(LED_TEMP, LOW);
  digitalWrite(BUZZER, LOW); // Evita erro de noTone() no boot

  dht.begin();

  // Verifica se os 3 certificados AWS foram gravados na Flash (LittleFS)
  certsOk = verificarCertificados();
  if (!certsOk)
  {
    imprimirLinhaLCD(1, "ERRO: SEM CERTS!");
    imprimirLinhaLCD(2, "Upload Filesystem");
    delay(2500);
  }

  iniciarConexao();

  // Aquece o MQ-2 por 20s enquanto processa Wi-Fi e MQTT em segundo plano
  Serial.println("Aquecendo o MQ-2 (20s)...");
  unsigned long inicioAquecimento = millis();
  int ultimoSegMostrado = -1;

  while (millis() - inicioAquecimento < TEMPO_AQUECIMENTO_MQ2_MS)
  {
    conectividade.update();
    verificarBotaoPortal();

    int restante = (int)((TEMPO_AQUECIMENTO_MQ2_MS - (millis() - inicioAquecimento) + 999) / 1000);
    if (restante != ultimoSegMostrado)
    {
      ultimoSegMostrado = restante;
      char msg[21];
      snprintf(msg, sizeof(msg), "Aquecendo MQ-2: %2ds", restante);
      imprimirLinhaLCD(1, msg);
    }

    delay(10);
  }

  imprimirLinhaLCD(1, "Calibrando MQ-2...");
  calibrarMQ2();

  // Faz primeira leitura imediata antes de entrar no loop
  lerSensores();

  Serial.println("SISTEMA INICIADO! Monitoramento ativo.");
}

//*==================== LOOP =====================================================
void loop()
{
  conectividade.update();
  verificarBotaoPortal();

  unsigned long agora = millis();

  // 1. Leitura dos sensores internos a cada 2 segundos
  if (agora - ultimaLeitura >= INTERVALO_LEITURA_MS)
  {
    ultimaLeitura = agora;
    lerSensores();
  }

  // 2. Consulta à API externa fora do callback Wi-Fi (evita travar handshake TLS)
  if (wifiOk && (precisaConsultarClima || (agora - ultimaConsultaApi >= INTERVALO_API_MS)))
  {
    precisaConsultarClima = false;
    ultimaConsultaApi = agora;
    consultarClima();
  }

  // 3. Envio de telemetria MQTT (com fila offline automática) a cada 5 segundos
  if (agora - ultimoEnvio_ms >= INTERVALO_ENVIO_MS)
  {
    ultimoEnvio_ms = agora;
    enviarTelemetria();
  }

  // 4. Alarme local (LEDs, Buzzer e botão de silenciar) e LCD
  controlarAlarme();
  atualizarLCD();
}

//*==================== UTILITÁRIOS ==============================================
void imprimirLinhaLCD(uint8_t linhaIdx, const char *texto)
{
  char buf[21];
  snprintf(buf, sizeof(buf), "%-20.20s", texto);
  lcd->setCursor(0, linhaIdx);
  lcd->print(buf);
}

bool verificarCertificados()
{
  if (!LittleFS.begin(false))
  {
    Serial.println("[ERRO] LittleFS nao montado! Execute 'Upload Filesystem Image' no PlatformIO.");
    return false;
  }

  bool temCa = LittleFS.exists(CERT_CA);
  bool temCrt = LittleFS.exists(CERT_DISPOSITIVO);
  bool temKey = LittleFS.exists(CERT_CHAVE);

  Serial.printf("[LittleFS] Certificados -> CA:%d | CRT:%d | KEY:%d\n", temCa, temCrt, temKey);

  if (!temCa || !temCrt || !temKey)
  {
    Serial.println("[ERRO] Certificado(s) ausente(s) em /certs/. Confira a pasta data/certs/ e grave o Filesystem.");
    return false;
  }

  return true;
}

//*==================== SENSORES =================================================
void calibrarMQ2()
{
  long soma = 0;
  const int amostras = 20;

  for (int i = 0; i < amostras; i++)
  {
    soma += analogRead(MQ2_PIN);
    conectividade.update();
    delay(50);
  }

  gasBase = (int)(soma / amostras);
  Serial.printf("MQ-2 calibrado! Base (ar limpo): %d / 4095\n", gasBase);
}

void lerSensores()
{
  valorGas = analogRead(MQ2_PIN);

  // Calcula percentual de gás acima da linha de base em ar limpo
  int faixaUtil = constrain(4095 - gasBase, 250, 1800);
  int deltaGas = valorGas - (gasBase + MARGEM_RUIDO_GAS);
  if (deltaGas < 0)
    deltaGas = 0;

  gasPct = constrain((deltaGas * 100) / faixaUtil, 0, 100);
  alertaGas = (gasPct >= LIMITE_GAS_PCT);

  float t = dht.readTemperature();
  float h = dht.readHumidity();

  if (isnan(t) || isnan(h))
  {
    leituraDhtOk = false;
    Serial.println("ERRO NA LEITURA DO DHT22! Confira a ligacao no GPIO 15.");
  }
  else
  {
    leituraDhtOk = true;
    tempIn = t;
    umidadeIn = h;
  }

  Serial.printf("Gas: %d (Base:%d | %d%% - %s) | Temp: %.1f C | Umid: %.0f %% | DHT: %s\n",
                valorGas,
                gasBase,
                gasPct,
                alertaGas ? "ALERTA" : "OK",
                tempIn,
                umidadeIn,
                leituraDhtOk ? "OK" : "ERRO");
}

//*==================== CONECTIVIDADE ============================================
void iniciarConexao()
{
  conectividade.definirPortalAutomatico(
      true,
      NOME_PORTAL,
      SENHA_PORTAL,
      QNT_FALHAS_ABRIR_PORTAL);

  conectividade.registrarCallbackPortalSalvo(aoSalvarPortal);
  conectividade.registrarCallbackWiFiConectado(aoConectarWifi);
  conectividade.registrarCallbackWiFiDesconectado(aoDesconectarWifi);
  conectividade.registrarCallbackMQTTConectado(aoConectarMQTT);
  conectividade.registrarCallbackMQTTDesconectado(aoDesconectarMQTT);
  conectividade.registrarCallbackMensagem(aoReceberMensagemMQTT);

  // Amplia a fila offline para comportar o JSON completo (~280 bytes) sem erro
  conectividade.configurarFila(20, 64, 512);
  conectividade.configurarStatus(BASE_TOPICO "/status");

  ConfigAWS confAWS = {
      BROKER,
      PORTA_BROKER,
      CLIENT_ID,
      CERT_CA,
      CERT_DISPOSITIVO,
      CERT_CHAVE};

  conectividade.beginAWS(WIFI_SALVO, confAWS, topicos);
}

//*==================== CALLBACKS ================================================
void aoSalvarPortal(const String &ssid)
{
  Serial.printf("Rede selecionada: %s\n", ssid.c_str());
}

void aoConectarWifi()
{
  wifiOk = true;
  Serial.printf(
      "Conectado a %s - IP %s\n",
      conectividade.ssidAtual().c_str(),
      WiFi.localIP().toString().c_str());

  // Sincroniza relógio NTP (necessário para TLS/AWS e timestamp do DynamoDB)
  configTime(-3 * 3600, 0, "pool.ntp.org", "a.st1.ntp.br");

  // Agenda consulta climática para rodar no loop sem bloquear o handshake MQTT
  precisaConsultarClima = true;
}

void aoDesconectarWifi()
{
  wifiOk = false;
  awsOk = false;
  Serial.println("WiFi desconectado - tentando reconectar.");
}

void aoConectarMQTT()
{
  awsOk = true;
  Serial.printf(
      "Conectado ao broker %s:%d como %s\n",
      BROKER,
      PORTA_BROKER,
      CLIENT_ID);
}

void aoDesconectarMQTT()
{
  awsOk = false;
  Serial.println("Broker desconectado - tentando reconectar.");
}

void aoReceberMensagemMQTT(const char *topico, const String &mensagem)
{
  Serial.printf("Mensagem recebida [%s]: %s\n", topico, mensagem.c_str());

  String msgUpper = mensagem;
  msgUpper.toUpperCase();

  if (msgUpper.indexOf("SILENCIAR") >= 0)
  {
    if (leituraDhtOk && tempIn >= LIMITE_TEMP)
      silenciadoTemp = true;
    if (alertaGas)
      silenciadoGas = true;

    Serial.println(">>> ALARME SILENCIADO REMOTAMENTE VIA MQTT! <<<");
    conectividade.publicar(1, "{\"status\":\"alarme_silenciado\",\"dispositivo\":\"" CLIENT_ID "\"}");
  }
  else if (msgUpper.indexOf("RECALIBRAR") >= 0)
  {
    calibrarMQ2();
    conectividade.publicar(1, "{\"status\":\"mq2_recalibrado\",\"dispositivo\":\"" CLIENT_ID "\"}");
  }
}

//*==================== CONSULTA OPEN METEO ======================================
void consultarClima()
{
  if (WiFi.status() != WL_CONNECTED)
    return;

  JsonDocument doc;
  JsonDocument filtro;

  filtro["current"]["temperature_2m"] = true;
  filtro["current"]["relative_humidity_2m"] = true;

  String resposta = pedirParaApi();

  if (resposta.length() == 0)
  {
    Serial.println("Nenhuma resposta recebida da API Open-Meteo.");
    dadosClimaDisponiveis = false;
    return;
  }

  DeserializationError erroJson = deserializeJson(
      doc,
      resposta,
      DeserializationOption::Filter(filtro));

  if (erroJson)
  {
    Serial.printf("Erro ao interpretar JSON da API: %s\n", erroJson.c_str());
    dadosClimaDisponiveis = false;
    return;
  }

  tempExtApi = doc["current"]["temperature_2m"].as<float>();
  umidadeExtApi = doc["current"]["relative_humidity_2m"].as<int>();
  dadosClimaDisponiveis = true;

  Serial.println("\n===== DADOS OPEN METEO =====");
  Serial.printf("Temp ext: %.2f C | Umidade ext: %d%%\n", tempExtApi, umidadeExtApi);
  Serial.println("============================\n");
}

String pedirParaApi()
{
  HTTPClient http;
  http.setConnectTimeout(3000);
  http.setTimeout(3000);

  if (!http.begin(enderecoApiTempo))
  {
    Serial.println("Falha ao iniciar HTTPClient para Open-Meteo.");
    return "";
  }

  int codigoHTTP = http.GET();
  String resposta;

  if (codigoHTTP == HTTP_CODE_OK)
  {
    resposta = http.getString();
  }
  else
  {
    Serial.printf("Erro na API Open-Meteo. Codigo HTTP: %d\n", codigoHTTP);
  }

  http.end();
  return resposta;
}

//*==================== TELEMETRIA MQTT ==========================================
void enviarTelemetria()
{
  static uint32_t sequencia = 0;

  bool alertaTemp = leituraDhtOk && (tempIn >= LIMITE_TEMP);

  JsonDocument doc;
  doc["dispositivo"] = CLIENT_ID;
  doc["seq"] = sequencia++;

  // Timestamp enviado como String para bater com a Sort Key 'timestamp_esp32' (String) do DynamoDBv2
  time_t agoraEpoch = time(nullptr);
  unsigned long tsAtual = (agoraEpoch > 1700000000) ? (unsigned long)agoraEpoch : (millis() / 1000UL);
  doc["timestamp_esp32"] = String(tsAtual);
  doc["timestamp"] = tsAtual;

  if (leituraDhtOk)
  {
    doc["temperatura"] = tempIn;
    doc["umidade"] = umidadeIn;
  }
  else
  {
    doc["temperatura"] = nullptr;
    doc["umidade"] = nullptr;
  }

  doc["gas"] = valorGas;
  doc["gas_base"] = gasBase;
  doc["gas_pct"] = gasPct;
  doc["alerta_gas"] = alertaGas;
  doc["alerta_temp"] = alertaTemp;
  doc["silenciado"] = (silenciadoTemp || silenciadoGas);

  if (dadosClimaDisponiveis)
  {
    doc["temp_externa"] = tempExtApi;
    doc["umidade_externa"] = umidadeExtApi;
  }
  else
  {
    doc["temp_externa"] = nullptr;
    doc["umidade_externa"] = nullptr;
  }

  doc["rssi"] = wifiOk ? WiFi.RSSI() : 0;

  String json;
  serializeJson(doc, json);

  // Publica no índice 0 (senai134/techguard_esp32/telemetria) ou enfileira se offline
  bool enviouMsg = conectividade.publicar(0, json);

  Serial.printf(
      "Telemetria %s: %s\n",
      enviouMsg ? "enviada" : "na fila",
      json.c_str());
}

//*==================== CONTROLE DO ALARME =======================================
void controlarAlarme()
{
  unsigned long agora = millis();

  bool perigoTemp = leituraDhtOk && (tempIn >= LIMITE_TEMP);
  bool perigoGas = alertaGas;

  if (!perigoTemp)
    silenciadoTemp = false;
  if (!perigoGas)
    silenciadoGas = false;

  bool ativoTemp = perigoTemp && !silenciadoTemp;
  bool ativoGas = perigoGas && !silenciadoGas;

  bool leitura = digitalRead(BOTAO_ALARME);

  if (leitura != leituraBotaoAnterior)
  {
    tempoMudancaBotao = agora;
    leituraBotaoAnterior = leitura;
  }

  if (agora - tempoMudancaBotao >= TEMPO_DEBOUNCE_MS && leitura != botaoEstavel)
  {
    botaoEstavel = leitura;

    if (botaoEstavel == LOW && (ativoTemp || ativoGas))
    {
      if (ativoTemp)
        silenciadoTemp = true;
      if (ativoGas)
        silenciadoGas = true;

      Serial.println(">>> ALARME SILENCIADO PELO BOTAO! <<<");

      ativoTemp = perigoTemp && !silenciadoTemp;
      ativoGas = perigoGas && !silenciadoGas;
    }
  }

  if (ativoTemp || ativoGas)
  {
    if (agora - tempoPiscar >= INTERVALO_PISCAR_MS)
    {
      tempoPiscar = agora;
      estadoPisca = !estadoPisca;
    }
  }
  else
  {
    estadoPisca = false;
  }

  digitalWrite(LED_TEMP, ativoTemp ? estadoPisca : LOW);
  digitalWrite(LED_GAS, ativoGas ? estadoPisca : LOW);

  static bool somLigado = false;
  bool deveTocar = (ativoTemp || ativoGas) && estadoPisca;

  if (deveTocar && !somLigado)
  {
    tone(BUZZER, 1000);
    somLigado = true;
  }
  else if (!deveTocar && somLigado)
  {
    noTone(BUZZER);
    somLigado = false;
  }
}

//*==================== ATUALIZAÇÃO DO LCD (20 COLUNAS FIXAS) ====================
void atualizarLCD()
{
  unsigned long agora = millis();

  if (agora - ultimaAtualizacaoLCD < 1000)
    return;
  ultimaAtualizacaoLCD = agora;

  if (agora - ultimaTroca >= 3000)
  {
    ultimaTroca = agora;
    statusDaTela = !statusDaTela;
  }

  char linha[21];

  bool perigoTemp = leituraDhtOk && (tempIn >= LIMITE_TEMP);
  bool perigoGas = alertaGas;
  bool alerta = perigoTemp || perigoGas;
  bool silenciado = alerta && (!perigoTemp || silenciadoTemp) && (!perigoGas || silenciadoGas);

  if (!statusDaTela)
  {
    if (leituraDhtOk)
      snprintf(linha, sizeof(linha), "In:%.1fC U:%d%%", tempIn, (int)umidadeIn);
    else
      snprintf(linha, sizeof(linha), "In:--.-C U:--%% ERR");
    imprimirLinhaLCD(0, linha);

    if (dadosClimaDisponiveis)
      snprintf(linha, sizeof(linha), "Ext:%.1fC Gas:%d%%", tempExtApi, gasPct);
    else
      snprintf(linha, sizeof(linha), "Ext:--.-C Gas:%d%%", gasPct);
    imprimirLinhaLCD(1, linha);
  }
  else
  {
    snprintf(linha, sizeof(linha), "%s %s", wifiOk ? "WiFi:ON " : "WiFi:OFF", awsOk ? "AWS:ON" : "AWS:OFF");
    imprimirLinhaLCD(0, linha);

    if (!certsOk)
      imprimirLinhaLCD(1, "ERRO: SEM CERTS!");
    else
      imprimirLinhaLCD(1, alerta ? "STATUS: ALERTA!" : "STATUS: NORMAL");
  }

  const char *msg = "";
  if (perigoTemp && perigoGas)
    msg = "TEMP+GAS ALTOS";
  else if (perigoTemp)
    msg = "TEMP ALTA!";
  else if (perigoGas)
    msg = "GAS ALTO!";

  if (alerta)
  {
    snprintf(linha, sizeof(linha), "%s%s", msg, silenciado ? " (SIL)" : "");
    imprimirLinhaLCD(2, linha);
  }
  else
  {
    imprimirLinhaLCD(2, "");
  }

  imprimirLinhaLCD(3, "TechGuard | AWS IoT");
}

//*==================== BOTAO BOOT (PORTAL WIFI) =================================
void verificarBotaoPortal()
{
  static uint32_t tempoInicioAperto_ms = 0;

  bool estadoBotao = digitalRead(PINO_BOOT);

  if (estadoBotao == HIGH)
  {
    tempoInicioAperto_ms = 0;
    return;
  }

  if (tempoInicioAperto_ms == 0)
  {
    tempoInicioAperto_ms = millis();
  }

  uint32_t duracaoDoAperto = millis() - tempoInicioAperto_ms;

  if (duracaoDoAperto < TEMPO_BOTAO_ABRIR_PORTAL_MS)
    return;

  if (conectividade.portalAtivo())
    return;

  tempoInicioAperto_ms = 0;
  conectividade.iniciarPortalConfiguracao(
      NOME_PORTAL,
      SENHA_PORTAL,
      TEMPO_PORTAL_SEG);
}
