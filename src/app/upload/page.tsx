import { ArchiveUploader } from "../archive-uploader";

export default function PsgUploadPage() {
  return (
    <ArchiveUploader
      title="Загрузка PSG-Audio v3"
      apiPrefix="/api/psg-upload"
      successPath="training-data/psg-prepared.zip"
      description={
        <>
          Архив будет передан частями и сохранён как{" "}
          <code>training-data/psg-prepared.zip</code>.
        </>
      }
      fieldLabel="ZIP-архив PSG-Audio (до 800 МиБ)"
    />
  );
}
