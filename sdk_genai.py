from google import genai

# Inicialize o cliente apontando para a versão beta/live da API
client = genai.Client(http_options={"api_version": "v1beta"})

# Para arquivos pré-gravados usa-se o modelo padrão de transcrição:
# response = client.models.generate_content(
#     model='gemini-3.5-transcribe',
#     contents=[audio_file, "Transcreva este áudio com marcações de tempo."]
# )
