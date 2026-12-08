FROM python:3.12-slim
WORKDIR /app
COPY api/requirements.txt ./api/requirements.txt
RUN pip install --no-cache-dir -r api/requirements.txt uvicorn==0.55.0
COPY api ./api
COPY data_sample ./data_sample
ENV CANOPY_DEV_SAMPLE=1 CANOPY_ALLOW_NO_BOUNDARIES=1 CANOPY_SPATIAL_INDEX=1 GDAL_CACHEMAX=128
EXPOSE 8011
CMD ["uvicorn", "api.index:app", "--host", "0.0.0.0", "--port", "8011"]
