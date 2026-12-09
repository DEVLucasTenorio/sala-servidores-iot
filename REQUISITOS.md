# 📋 Levantamento de Requisitos — Sala de Servidores Inteligente

## 1. Requisitos Funcionais (RF)

| ID | Requisito | Descrição |
| :--- | :--- | :--- |
| **RF01** | Leitura de Temperatura | Ler continuamente a temperatura interna da sala via sensor **DHT22** (`GPIO 7`). |
| **RF02** | Detecção de Gás e Fumaça | Ler o nível de gases/fumaça via **MQ-2** analógico (`GPIO 4`) e limiar digital (`GPIO 5`). |
| **RF03** | Consulta de Clima Externo | Consultar periodicamente a temperatura externa de São Caetano do Sul via API **Open-Meteo** (HTTPS). |
| **RF04** | Exibição em Display LCD | Mostrar no **LCD 16x2 I2C** as leituras internas, temperatura externa, diferença térmica e status do sistema. |
| **RF05** | Semáforo de Status (LEDs) | Indicar estado via 3 LEDs: **Verde** (`GPIO 12` - Normal), **Amarelo** (`GPIO 13` - Aviso) e **Vermelho** (`GPIO 14` - Crítico). |
| **RF06** | Alarme Sonoro (Buzzer) | Acionar o **Buzzer** (`GPIO 6`) em modo intermitente (aviso) ou sirene bitonal (crítico) sem travar o loop. |
| **RF07** | Interação por Botão Físico | Usar o botão (`GPIO 17` com *pull-up* externo de 10 kΩ) para silenciar o buzzer durante alertas ou alternar telas do LCD em estado normal. |
| **RF08** | Telemetria MQTT na AWS | Publicar payload JSON no **AWS IoT Core** no tópico `senai134/<dispositivo>/telemetria` com fila offline. |
| **RF09** | Persistência no DynamoDB | Gravar automaticamente os registros via *IoT Rule* no **AWS DynamoDB** (`dispositivo` + `timestamp`). |

---

## 2. Requisitos Não Funcionais (RNF)

| ID | Categoria | Descrição |
| :--- | :--- | :--- |
| **RNF01** | Desempenho | Execução totalmente não-bloqueante utilizando `millis()` no loop principal (sem `delay()` travando botão ou buzzer). |
| **RNF02** | Resiliência | Tolerância a falhas de leitura do DHT22 (filtro de 3 falhas consecutivas), queda de Wi-Fi e indisponibilidade da API externa. |
| **RNF03** | Segurança | Comunicação TLS na AWS IoT Core e bloqueio total de certificados (`.pem`, `.key`, `.crt`) e senhas no Git via `.gitignore` e CI. |
| **RNF04** | Portabilidade | Projeto estruturado em **PlatformIO** com versão de validação em circuito simulado no **Wokwi**. |

---

## 3. Regras de Negócio (RN)

* **RN01 — Alerta Térmico:** Temperatura interna >= 27,0 °C dispara nível **Aviso** (`TEMP ALTA`); >= 35,0 °C dispara nível **Crítico** (`TEMP CRIT`).
* **RN02 — Alerta de Gás/Incêndio:** Leitura do MQ-2 >= 60% dispara **Aviso** (`GAS ALTO`); >= 80% ou `DOUT == LOW` dispara **Crítico** (`PERIGO GAS`).
* **RN03 — Diagnóstico de Ar-Condicionado:** Se a temperatura interna for >= 25,0 °C e estiver >= 4,0 °C acima da temperatura externa retornada pela Open-Meteo, dispara aviso `FALHA AC`.
* **RN04 — Escalonamento de Alarme:** Silenciar um alerta de nível **Aviso** pelo botão não impede a sirene de tocar novamente caso o incidente evolua para nível **Crítico**.

---

## 4. Histórias de Usuário

* **HU01:** *Como operador de TI*, quero visualizar a temperatura e o nível de gás no LCD e nos LEDs para identificar riscos na sala imediatamente ao entrar.
* **HU02:** *Como gestor de infraestrutura*, quero comparar a temperatura interna com a externa da cidade para detectar falha no ar-condicionado antes que os servidores desliguem.
* **HU03:** *Como técnico de plantão*, quero silenciar o alarme sonoro no botão físico enquanto investigo o incidente, mantendo o LED de alerta ativo até a normalização.
* **HU04:** *Como analista de sistemas*, quero consultar o histórico de telemetria salvo no DynamoDB para auditar ocorrências e horários de pico térmico.
