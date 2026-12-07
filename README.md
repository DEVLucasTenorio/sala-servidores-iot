# Sala de Servidores Inteligente — Sistema IoT com ESP32, API e AWS

Projeto desenvolvido na turma de **Técnico em Desenvolvimento de Sistemas (SENAI)** sob orientação dos professores **Thiago Oliveira** e **Felipe Tadeu**.

## 1. Sobre o Projeto
Sistema IoT baseado em **ESP32** para monitoramento inteligente de uma **sala de servidores**, utilizando comunicação Wi-Fi + MQTT não-bloqueante com fila offline (baseado no modelo `ConectividadeESP32`).

### Arquitetura e Funcionalidades
- **Sensores:** Leitura contínua de **temperatura** e **umidade** interna da sala de servidores.
- **API Externa (Open-Meteo):** Consulta da temperatura externa da cidade para comparação com a temperatura interna da sala.
- **Display LCD:** Exibição em tempo real das leituras dos sensores, temperatura externa (API) e status da conexão.
- **LEDs indicadores:** Indicação visual de status (conectado à nuvem / alerta de temperatura ou umidade).
- **Botão físico:** Ação para **silenciar o alerta** localmente.
- **AWS IoT Core:** Publicação de telemetria em JSON (`sensores` + `dado da API` + `timestamp`) via MQTT no tópico `senai134/<dispositivo>/telemetria`.
- **AWS DynamoDB:** Regra no IoT Core gravando automaticamente os registros na tabela (`dispositivo` como chave de partição e `timestamp` como chave de classificação).

## 2. Integrantes do Grupo
- **Lucas Tenorio de Miranda** — Responsável pelo repositório
- **Gabriel Pedrão Catapane** — Product Owner (P.O.)
- **Mateus Rossi Reis** — Desenvolvedor
- **Felipe Borges Ribeiro** — Desenvolvedor
- **Derick Nunes da Silva** — Desenvolvedor

## 3. Estrutura do Repositório

    sala-servidores-iot/
    ├── README.md          # Documentação geral, montagem, execução e prints
    ├── REQUISITOS.md      # Levantamento de requisitos (RF, RNF, RN, histórias e arquitetura)
    ├── platformio.ini     # Configuração do projeto PlatformIO
    ├── .gitignore         # Bloqueio de certificados (.pem) e chaves privadas (.key)
    └── src/
        └── main.cpp       # Código-fonte principal do ESP32

## 4. Como Montar (Hardware)
*Em desenvolvimento — adicionar esquema elétrico e pinagem (ESP32, sensor de temperatura/umidade, 2 LEDs, botão e display LCD).*

## 5. Como Rodar
1. Clone o repositório e abra a pasta no **VS Code** com a extensão **PlatformIO**.
2. Insira suas credenciais Wi-Fi e os certificados da **AWS IoT Core** localmente (nunca faça commit de arquivos `.key` ou `.pem`).
3. Compile e faça o upload para o ESP32 pelo PlatformIO.
4. No console da AWS (Learner Lab), valide as mensagens no **MQTT Test Client** e os registros na tabela do **DynamoDB**.

## 6. Evidências e Prints
*Adicionar ao longo da semana: prints do Serial Monitor, LCD funcionando, MQTT Test Client na AWS, tabela no DynamoDB e link do vídeo de demonstração (até 3 min).*
