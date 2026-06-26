"""Root conftest — garante que QCC_SECRET está definido antes de qualquer import."""
import os
os.environ.setdefault('QCC_SECRET', 'test-secret-for-qcc-ticket-32-bytes-minimum')
os.environ.setdefault('QCC_RETURN_RESET_TOKEN', '1')
