# 🖥️ Sala de Servidores Inteligente — IoT com ESP32, API e AWS

![ESP32](https://img.shields.io/badge/Hardware-ESP32-E7352C?style=for-the-badge&logo=espressif&logoColor=white)
![CI Status](https://github.com/DEVLucasTenorio/sala-servidores-iot/actions/workflows/ci.yml/badge.svg)
![PlatformIO](https://img.shields.io/badge/IDE-PlatformIO-FF7F00?style=for-the-badge&logo=platformio&logoColor=white)
![AWS IoT](https://img.shields.io/badge/Cloud-AWS_IoT_Core_%26_DynamoDB-232F3E?style=for-the-badge&logo=amazonaws&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green?style=for-the-badge)

Projeto desenvolvido na turma de **Técnico em Desenvolvimento de Sistemas (SENAI)** sob orientação dos professores **Thiago Oliveira** e **Felipe Tadeu**.

---

## 1. Sobre o Projeto

Sistema IoT baseado em **ESP32** para monitoramento ambiental e prevenção de incidentes em salas de servidores, utilizando comunicação **Wi-Fi + MQTT não-bloqueante** com fila offline (baseado no modelo `ConectividadeESP32`).

### Arquitetura e Funcionalidades
* **Sensores Locais:** Leitura contínua de temperatura interna (**DHT22**) e detecção de fumaça/gases inflamáveis (**MQ-2** analógico e digital).
* **API Externa (Open-Meteo):** Consulta periódica da temperatura externa de São Caetano do Sul para detectar falha no ar-condicionado quando a sala fica >= 4 °C mais quente que o ambiente externo.
* **Display LCD 16x2 I2C:** Alternância automática (ou manual via botão) entre as leituras internas e a comparação térmica com a API externa.
* **Semáforo Visual e Alarme Sonoro:** 3 LEDs indicadores (**Verde**, **Amarelo** e **Vermelho**) combinados com **Buzzer** de dois níveis de urgência.
* **Botão Físico:** Silencia o alarme sonoro durante alertas ou alterna a tela do LCD em operação normal.
* **AWS IoT Core:** Publicação de telemetria em JSON via MQTT no tópico `senai134/<dispositivo>/telemetria`.
* **AWS DynamoDB:** Regra no IoT Core gravando automaticamente os registros na tabela (`dispositivo` como chave de partição e `timestamp` como chave de classificação).

---

## 2. Regras de Monitoramento e Alertas

| Nível | LED | Buzzer | Condição de Disparo |
| :--- | :--- | :--- | :--- |
| **Normal** | 🟢 Verde fixo | Desligado | Temperatura < 27 °C, gás < 60% e Wi-Fi online |
| **Aviso** | 🟡 Amarelo piscando | Bipe intermitente | Temp. >= 27 °C, gás >= 60%, falha de AC (Delta >= 4 °C) ou falha de leitura |
| **Crítico** | 🔴 Vermelho rápido | Sirene bitonal | Temp. >= 35 °C (`TEMP CRIT`), gás >= 80% / `DOUT` ativo (`PERIGO GAS`) ou ambos (`FOGO+CALOR`) |

---

## 3. Pinagem e Componentes (Hardware)

### Lista de Materiais
* 1x Placa **ESP32**
* 1x Sensor de temperatura **DHT22**
* 1x Sensor de gás e fumaça **MQ-2**
* 1x Display **LCD 16x2 com módulo I2C**
* 3x **LEDs** (Verde, Amarelo e Vermelho)
* 4x **Resistores** (3x 220 Ω para os LEDs + 1x 10 kΩ pull-up externo para o botão)
* 1x **Buzzer** ativo/passivo
* 1x **Botão táctil** (pushbutton) e jumpers macho-macho / fêmea-macho

### Mapa de Conexões no ESP32

| Componente | Pino no Componente | Pino no ESP32 | Observação |
| :--- | :---: | :---: | :--- |
| **Sensor MQ-2** | `AOUT` | `GPIO 4` | Leitura analógica (0 a 100%) |
| **Sensor MQ-2** | `DOUT` | `GPIO 5` | Alerta digital de limiar (`LOW` = gás detectado) |
| **Buzzer** | `+` (Positivo) | `GPIO 6` | Negativo ligado ao `GND` |
| **Sensor DHT22** | `DATA` | `GPIO 7` | `VCC` em `3V3` e `GND` em `GND` |
| **LED Verde** | Ânodo (`+`) | `GPIO 12` | Em série com resistor de 220 Ω |
| **LED Amarelo** | Ânodo (`+`) | `GPIO 13` | Em série com resistor de 220 Ω |
| **LED Vermelho** | Ânodo (`+`) | `GPIO 14` | Em série com resistor de 220 Ω |
| **Botão Físico** | Terminal 1 | `GPIO 17` | Com resistor pull-up de 10 kΩ para `3V3` e outro lado no `GND` |
| **LCD 16x2 I2C** | `SDA` / `SCL` | Barramento I2C | `VCC` em `5V` e `GND` em `GND` (`8/9` no ESP32-S3 ou `21/22` no ESP32 clássico) |

---

## 4. Estrutura do Repositório

~~~text
sala-servidores-iot/
├── README.md                  # Documentação principal, pinagem e instruções
├── REQUISITOS.md              # Levantamento de requisitos (RF, RNF, RN e arquitetura)
├── CHANGELOG.md               # Histórico de evolução do projeto
├── LICENSE                    # Licença MIT
├── platformio.ini             # Configuração e dependências do PlatformIO
├── .gitignore                 # Bloqueio de certificados (.pem, .key) e credenciais locais
├── .gitattributes             # Padronização de quebra de linha (LF)
├── include/
│   └── secrets.h.example      # Modelo de credenciais Wi-Fi e endpoint AWS
├── src/
│   └── main.cpp               # Código-fonte principal embarcado no ESP32
├── wokwi/
│   ├── diagram.json           # Esquema do circuito para simulação no Wokwi
│   └── sketch.ino             # Código adaptado para simulação e testes de falha
└── docs/
    └── referencia-template/   # Arquivos de referência do template ConectividadeESP32
~~~

---

## 5. Como Rodar

1. Clone o repositório e abra a pasta no **VS Code** com a extensão **PlatformIO**.
2. Copie `include/secrets.h.example` para `include/secrets.h` e preencha seu Wi-Fi (2.4 GHz) e dados da AWS *(nunca faça commit de arquivos `.key`, `.pem` ou `secrets.h`)*.
3. Clique em **Build** (`✓`) e depois em **Upload** (`→`) na barra inferior do PlatformIO para gravar no ESP32.
4. Abra o **Serial Monitor** (`115200 baud`) para acompanhar a leitura dos sensores, a API Open-Meteo e o JSON enviado.
5. No console da **AWS (Learner Lab)**, valide as mensagens no **MQTT Test Client** e os registros gravados na tabela do **DynamoDB**.

---

## 6. Integrantes do Grupo

* **Lucas Tenorio de Miranda** — Responsável pelo repositório
* **Gabriel Pedrão Catapane** — Product Owner (P.O.)
* **Mateus Rossi Reis** — Desenvolvedor
* **Felipe Borges Ribeiro** — Desenvolvedor
* **Derick Nunes da Silva** — Desenvolvedor

---

## 7. Evidências e Demonstração

* [ ] Print do Serial Monitor e telemetria JSON
* [ ] Foto da montagem física na protoboard e LCD operando
* [ ] Print do MQTT Test Client recebendo dados na AWS IoT Core
* [ ] Print dos registros salvos na tabela do AWS DynamoDB
* [ ] Link do vídeo de demonstração (até 3 minutos)

---

## 8. Documentação Complementar

* 📐 **[Arquitetura e Contrato AWS](docs/ARQUITETURA.md)** — Diagrama Mermaid, tópico MQTT, regra SQL e exemplo de payload JSON.
* 📋 **[Requisitos do Sistema](REQUISITOS.md)** — Requisitos Funcionais (RF), Não Funcionais (RNF), Regras de Negócio (RN) e Histórias de Usuário.
* 🤝 **[Guia de Contribuição](CONTRIBUTING.md)** — Fluxo de branches, Pull Requests e padrão *Conventional Commits*.
* 📝 **[Histórico de Versões](CHANGELOG.md)** — Registro de evolução do projeto.
