import axios from 'axios';

const API_BASE_URL =
  import.meta.env.VITE_API_URL || 'http://localhost:5050/api';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 120_000,
});

export async function checkHealth() {
  const response = await apiClient.get('/health');
  return response.data;
}

export async function extractDocumentApi(
  file,
  language = 'eng+hin',
  { onUploadProgress } = {}
) {
  const formData = new FormData();
  formData.append('file', file);
  if (language) {
    formData.append('language', language);
  }
  const response = await apiClient.post('/ocr/extract', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress,
  });
  return response.data;
}

export async function createTripBatchApi(files, language = 'eng+hin', hints = []) {
  const formData = new FormData();
  files.forEach((file) => {
    formData.append('files', file);
  });
  if (language) {
    formData.append('language', language);
  }
  if (hints.length > 0) {
    formData.append('hints', JSON.stringify(hints));
  }
  const response = await apiClient.post('/trips/extract', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return response.data;
}

export async function getTripJobApi(jobId) {
  const response = await apiClient.get(`/trips/${encodeURIComponent(jobId)}`);
  return response.data;
}

export async function reverifyTripApi(documents) {
  const response = await apiClient.post('/trips/reverify', { documents });
  return response.data;
}

export async function reparseRawTextApi({ documentType, rawText, pages = [] }) {
  const response = await apiClient.post('/ocr/reparse', {
    documentType,
    rawText,
    pages,
  });
  return response.data;
}
