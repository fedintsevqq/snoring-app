import { ArchiveUploader } from "../archive-uploader";

export default function ModelUploadPage() {
  return (
    <ArchiveUploader
      title="Загрузка AST v6.2"
      apiPrefix="/api/model-upload"
      successPath="training-data/model-uploads/snore-v6.2-mac.zip"
      description={
        <>
          Выберите архив <code>snore-v6.2-mac.zip</code>. Он будет загружен в
          рабочую область, чтобы извлечь веса модели и проверить контрольные
          суммы. Архив не добавляется в Git.
        </>
      }
      fieldLabel="Архив модели (до 800 МиБ)"
    />
  );
}
