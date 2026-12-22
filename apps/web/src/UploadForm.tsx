import { MAX_FILE_BYTES } from '@expenses/core/limits';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, uploadReport } from './api.ts';
import { reportLink } from './navigation.ts';

const MAX_MEGABYTES = MAX_FILE_BYTES / 1024 / 1024;

export function UploadForm() {
  const [file, setFile] = useState<File>();
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState<string>();
  const isUploading = progress !== undefined;
  const isTooLarge = file !== undefined && file.size > MAX_FILE_BYTES;

  // Leaving stops an upload, unlike processing, so the browser asks first.
  useEffect(() => {
    if (!isUploading) return;
    const askFirst = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', askFirst);
    return () => window.removeEventListener('beforeunload', askFirst);
  }, [isUploading]);

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file || isTooLarge || isUploading) return;
    setError(undefined);
    setProgress(0);
    try {
      window.location.hash = reportLink(await uploadReport(file, setProgress));
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : 'The upload did not finish. Try again.');
      setProgress(undefined);
    }
  }

  return (
    <form className="card" onSubmit={upload}>
      <label htmlFor="file">CSV file, up to {MAX_MEGABYTES} MB</label>
      <p id="file-help" className="hint">
        The first row must contain the columns <b>amount</b>, <b>currency</b> and <b>category</b>.
      </p>
      <input
        id="file"
        type="file"
        accept=".csv,text/csv"
        required
        disabled={isUploading}
        aria-describedby="file-help upload-message"
        onChange={(event) => {
          setFile(event.target.files?.[0]);
          setError(undefined);
        }}
      />
      <button type="submit" disabled={!file || isTooLarge || isUploading}>
        {isUploading ? 'Uploading…' : 'Upload'}
      </button>

      <div id="upload-message" role="alert">
        {isTooLarge ? (
          <p className="error">This file is larger than {MAX_MEGABYTES} MB. Split it and upload the parts separately.</p>
        ) : null}
        {error ? <p className="error">{error}</p> : null}
      </div>
      {isUploading ? (
        <div>
          <progress max={100} value={progress} aria-label="Upload progress" /> {progress}%
          <p className="hint">Keep this page open until the upload finishes. After that you can leave.</p>
        </div>
      ) : null}
    </form>
  );
}
