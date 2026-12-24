# Foilio skannermotor utan AI. Indexfilerna ligger på en volym (DATA_DIR), inte i avbildningen.
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY engine.py app.py bootstrap.py ./
# Minnet (2026-10-08): kapa glibc-arenorna och faiss/OpenMP-trådarna — se app.py:s _trim().
# OPENCV_IO_MAX_IMAGE_PIXELS (2026-12-24): en enfärgad PNG på 1 MB kan packas upp till 3 GB och ta ner motorn.
# 25 megapixlar är långt över både skanningarna (högst 1280 px) och katalogbilderna. OpenCV kastar cv2.error.
ENV DATA_DIR=/data PYTHONUNBUFFERED=1 MALLOC_ARENA_MAX=2 OMP_NUM_THREADS=4 OPENBLAS_NUM_THREADS=1 OPENCV_IO_MAX_IMAGE_PIXELS=25000000
CMD ["python", "app.py"]
