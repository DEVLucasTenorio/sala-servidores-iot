#include <Arduino.h>
#include <WiFi.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>
#include <ConectividadeESP32.h>
#include <time.h>

//*==================== PINOS E CONSTANTES DE HARDWARE ===========================
#define DHTPIN 17
#define DHTTYPE DHT22
#define MQ2_PIN 4       // Canal ADC1 (funciona junto com Wi-Fi)
#define LED_GAS 12      // LED indicador de gás
#define LED_TEMP 13     // LED indicador de temperatura
#define BOTAO_ALARME 6  // Botão físico para silenciar alerta sonoro/visual
#define BUZZER 18       // Buzzer passivo (tone/noTone)

#define I2C_SDA 8       // SDA do LCD 20x4 no ESP32-S3
#define I2C_SCL 9       // SCL do LCD 20x4 no ESP32-S3

const int PINO_BOOT = 0; // Botão BOOT da placa (segurar 3s abre portal Wi-Fi)
const uint32_t TEMPO_BOTAO_ABRIR_PORTAL_MS = 3000;

const int LIMITE_GAS = 2000; // Escala ADC do ESP32 (0 a 4095)
const float LIMITE_TEMP = 27.0;

const unsigned long INTERVALO_LEITURA_MS = 2000;
const unsigned long INTERVALO_ENVIO_MS = 5000;
const unsigned long INTERVALO_API_MS = 600000; // 10 minutos
const unsigned long INTERVALO_PISCAR_MS = 500;
const unsigned long TEMPO_DEBOUNCE_MS = 50;

//*==================== OPEN METEO (HTTP LEVE PARA NAO BUGAR LCD) ================
const char *enderecoApiTempo =
    "http://api.open-meteo.com/v1/forecast?latitude=-23.623&longitude=-46.551&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,weather_code,wind_speed_10m,pressure_msl&timezone=America/Sao_Paulo";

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
LiquidCrystal_I2C lcd(0x27, 20, 4);
DHT dht(DHTPIN, DHTTYPE);

//*==================== PROTÓTIPOS ===============================================
String pedirParaApi(String codigo);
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
float tempIn = 24.5;
float umidadeIn = 52.0;
int valorGas = 0;

float tempExtApi = 0.0;
int umidadeExtApi = 0;

bool leituraDhtOk = false;
bool dadosClimaDisponiveis = false;
bool alertaGas = false;
bool wifiOk = false;
bool awsOk = false;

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

  // Inicializa I2C nos pinos do ESP32-S3 a 50 kHz (evita falhas no LCD em 3V3)
  Wire.begin(I2C_SDA, I2C_SCL);
  Wire.setClock(50000);

  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("techguard_esp32     ");
  lcd.setCursor(0, 1);
  lcd.print("Iniciando...        ");

  pinMode(PINO_BOOT, INPUT_PULLUP);
  pinMode(MQ2_PIN, INPUT);
  pinMode(LED_GAS, OUTPUT);
  pinMode(LED_TEMP, OUTPUT);
  pinMode(BUZZER, OUTPUT);
  pinMode(BOTAO_ALARME, INPUT_PULLUP);

  digitalWrite(LED_GAS, LOW);
  digitalWrite(LED_TEMP, LOW);
  noTone(BUZZER);

  dht.begin();
  iniciarConexao();

  // Aquece o MQ-2 por 20s enquanto já processa Wi-Fi e MQTT em segundo plano
  Serial.println("Aquecendo o MQ-2 (20s)...");
  lcd.setCursor(0, 1);
  lcd.print("Aquecendo MQ-2...   ");

  unsigned long inicioAquecimento = millis();
  while (millis() - inicioAquecimento < 20000)
  {
    conectividade.update();
    delay(10);
  }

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

  // 2. Atualização da API externa a cada 10 minutos
  if (wifiOk && (agora - ultimaConsultaApi >= INTERVALO_API_MS))
  {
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

//*==================== SENSORES =================================================
void lerSensores()
{
  valorGas = analogRead(MQ2_PIN);
  alertaGas = (valorGas > LIMITE_GAS);

  float t = dht.readTemperature();
  float h = dht.readHumidity();

  if (isnan(t) || isnan(h))
  {
    leituraDhtOk = false;
    Serial.println("ERRO NA LEITURA DO DHT22! Confira a ligacao.");
  }
  else
  {
    leituraDhtOk = true;
    tempIn = t;
    umidadeIn = h;
  }

  Serial.printf("Gas: %d (%s) | Temp: %.1f C | Umid: %.0f %%\n",
                valorGas, alertaGas ? "ALERTA" : "OK", tempIn, umidadeIn);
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

  // Sincroniza relógio NTP para gerar o timestamp exigido pelo DynamoDB
  configTime(-3 * 3600, 0, "pool.ntp.org", "a.st1.ntp.br");

  consultarClima();
  ultimaConsultaApi = millis();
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

  if (mensagem == "SILENCIAR" || mensagem.indexOf("SILENCIAR") >= 0)
  {
    if (tempIn >= LIMITE_TEMP)
      silenciadoTemp = true;
    if (alertaGas)
      silenciadoGas = true;

    Serial.println(">>> ALARME SILENCIADO REMOTAMENTE VIA MQTT! <<<");
    conectividade.publicar(1, "{\"status\":\"alarme_silenciado\",\"dispositivo\":\"" CLIENT_ID "\"}");
  }
}

//*==================== CONSULTA OPEN METEO ======================================
void consultarClima()
{
  JsonDocument doc;
  JsonDocument filtro;

  filtro["current"]["temperature_2m"] = true;
  filtro["current"]["relative_humidity_2m"] = true;

  String resposta = pedirParaApi("");

  if (resposta.length() == 0)
  {
    Serial.println("Nenhuma resposta recebida da API.");
    dadosClimaDisponiveis = false;
    return;
  }

  DeserializationError ErroJson = deserializeJson(
      doc,
      resposta,
      DeserializationOption::Filter(filtro));

  if (ErroJson)
  {
    Serial.println("Erro ao interpretar o JSON da API");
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

String pedirParaApi(String codigo)
{
  HTTPClient http;
  http.begin(enderecoApiTempo);

  int codigoHTTP = http.GET();
  String resposta;

  if (codigoHTTP == 200)
  {
    resposta = http.getString();
  }
  else
  {
    Serial.printf("Erro na API. Codigo HTTP: %d\n", codigoHTTP);
  }

  http.end();
  return resposta;
}

//*==================== TELEMETRIA MQTT ==========================================
void enviarTelemetria()
{
  static uint32_t sequencia = 0;

  JsonDocument doc;
  doc["dispositivo"] = CLIENT_ID;
  doc["seq"] = sequencia++;

  // Timestamp Unix (Sort Key Number no DynamoDB); usa uptime em segundos se o NTP ainda estiver sincronizando
  time_t agoraEpoch = time(nullptr);
  doc["timestamp"] = (agoraEpoch > 1700000000) ? (unsigned long)agoraEpoch : (millis() / 1000UL);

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
  doc["alerta_gas"] = alertaGas;
  doc["alerta_temp"] = (tempIn >= LIMITE_TEMP);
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

  doc["rssi"] = WiFi.RSSI();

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

  bool perigoTemp = tempIn >= LIMITE_TEMP;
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

//*==================== ATUALIZAÇÃO DO LCD (ESTÁVEL SEM CLEAR) ===================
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

  if (!statusDaTela)
  {
    snprintf(linha, sizeof(linha), "In:%.1fC U:%d%%      ", tempIn, (int)umidadeIn);
    linha[20] = '\0';
    lcd.setCursor(0, 0);
    lcd.print(linha);

    if (dadosClimaDisponiveis)
      snprintf(linha, sizeof(linha), "Ext:%.1fC %s       ", tempExtApi, alertaGas ? "GAS!" : "OK");
    else
      snprintf(linha, sizeof(linha), "Ext:--.-C %s       ", alertaGas ? "GAS!" : "OK");
    linha[20] = '\0';
    lcd.setCursor(0, 1);
    lcd.print(linha);
  }
  else
  {
    snprintf(linha, sizeof(linha), "%s %s      ", wifiOk ? "WiFi:ON" : "WiFi:OFF", awsOk ? "AWS:ON" : "AWS:OFF");
    linha[20] = '\0';
    lcd.setCursor(0, 0);
    lcd.print(linha);

    bool alerta = alertaGas || tempIn >= LIMITE_TEMP;
    snprintf(linha, sizeof(linha), "%s      ", alerta ? "STATUS:ALERTA!" : "STATUS:NORMAL");
    linha[20] = '\0';
    lcd.setCursor(0, 1);
    lcd.print(linha);
  }

  bool perigoTemp = tempIn >= LIMITE_TEMP;
  bool perigoGas = alertaGas;
  bool silenciado = (perigoTemp ? silenciadoTemp : true) && (perigoGas ? silenciadoGas : true);

  const char *msg = "";

  if (perigoTemp && perigoGas)
    msg = "TEMP+GAS ALTOS";
  else if (perigoTemp)
    msg = "TEMP ALTA!";
  else if (perigoGas)
    msg = "GAS ALTO!";

  if (perigoTemp || perigoGas)
    snprintf(linha, sizeof(linha), "%s%s          ", msg, silenciado ? " (SIL)" : "");
  else
    snprintf(linha, sizeof(linha), "                    ");
  linha[20] = '\0';
  lcd.setCursor(0, 2);
  lcd.print(linha);

  snprintf(linha, sizeof(linha), "TechGuard | AWS IoT ");
  linha[20] = '\0';
  lcd.setCursor(0, 3);
  lcd.print(linha);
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

  conectividade.iniciarPortalConfiguracao(
      NOME_PORTAL,
      SENHA_PORTAL,
      TEMPO_PORTAL_SEG);
}