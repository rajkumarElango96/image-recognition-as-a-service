"""
Image classifier using AWS Rekognition.
Usage: python3 image_classification.py <path-to-image>
Prints the top label (e.g. "Cat", "Car", "Mountain") to stdout.
"""

import sys
import boto3

rekognition = boto3.client('rekognition', region_name='us-east-1')

def classify(image_path):
    with open(image_path, 'rb') as f:
        image_bytes = f.read()

    response = rekognition.detect_labels(
        Image={'Bytes': image_bytes},
        MaxLabels=1,
        MinConfidence=70
    )

    if response.get('Labels'):
        return response['Labels'][0]['Name']
    return 'unknown'

if __name__ == '__main__':
    if len(sys.argv) < 2:
        print('Usage: python3 image_classification.py <image_path>')
        sys.exit(1)
    print(classify(sys.argv[1]))
