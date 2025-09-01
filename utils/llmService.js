/**
 * LLM分析服务
 * 支持多种LLM模型的文本分析和批注功能
 */

/**
 * 预定义的API配置
 */
const API_CONFIGS = {
  kimi: {
    baseURL: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k'
  },
  deepseek: {
    baseURL: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat'
  },
  custom: {
    baseURL: '',
    model: 'gpt-3.5-turbo'
  },
  custom: {
    baseURL: '',
    model: 'Qwen-14B',
    apiKey: ''
  }
}

/**
 * 智能文本分割函数
 * 按照句号/感叹号/问号/段落的维度进行分割，确保每个chunk最少10个字
 * @param {string} text - 要分割的文本
 * @returns {Array} - 分割后的文本块数组
 */
function intelligentTextChunking(text) {
  if (!text || typeof text !== 'string') return []
  
  // 清理文本，移除HTML标签但保留换行
  const cleanText = text.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ')
  
  const chunks = []
  const minChunkLength = 10
  
  // 按段落分割（双换行或单换行）
  const paragraphs = cleanText.split(/\n\s*\n|\n/).filter(p => p.trim())
  
  for (const paragraph of paragraphs) {
    if (paragraph.trim().length < minChunkLength) {
      // 段落太短，尝试与前一个chunk合并
      if (chunks.length > 0) {
        chunks[chunks.length - 1] += '\n' + paragraph.trim()
      } else {
        chunks.push(paragraph.trim())
      }
      continue
    }
    
    // 按句子分割（句号、感叹号、问号）
    const sentences = paragraph.split(/([。！？])/).filter(s => s.trim())
    let currentChunk = ''
    
    for (let i = 0; i < sentences.length; i++) {
      const sentence = sentences[i]
      
      // 如果是标点符号，添加到当前chunk
      if (['。', '！', '？'].includes(sentence)) {
        currentChunk += sentence
        
        // 检查chunk长度
        if (currentChunk.length >= minChunkLength) {
          chunks.push(currentChunk.trim())
          currentChunk = ''
        }
      } else {
        currentChunk += sentence
      }
    }
    
    // 处理剩余的chunk
    if (currentChunk.trim()) {
      if (currentChunk.length >= minChunkLength) {
        chunks.push(currentChunk.trim())
      } else if (chunks.length > 0) {
        // 太短的chunk与前一个合并
        chunks[chunks.length - 1] += currentChunk
      } else {
        chunks.push(currentChunk.trim())
      }
    }
  }
  
  // 最终检查，确保所有chunks都满足最小长度要求
  const finalChunks = []
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]
    if (chunk.length >= minChunkLength) {
      finalChunks.push(chunk)
    } else if (finalChunks.length > 0) {
      // 与前一个chunk合并
      finalChunks[finalChunks.length - 1] += ' ' + chunk
    } else if (i < chunks.length - 1) {
      // 与下一个chunk合并
      chunks[i + 1] = chunk + ' ' + chunks[i + 1]
    } else {
      // 最后一个chunk，即使长度不够也保留
      finalChunks.push(chunk)
    }
  }
  
  return finalChunks
}

/**
 * 调用LLM API进行文本分析
 * @param {string} text - 要分析的文本
 * @param {string} prompt - 分析提示词
 * @param {Object} config - API配置
 * @returns {Promise<Array>} - 分析结果数组
 */
export async function analyzeLLM(text, prompt, config) {
  try {
    const { selectedModel, apiUrl, apiKey } = config
    
    if (!apiKey) {
      throw new Error('请先配置API Key')
    }
    
    // 获取API配置
    const apiConfig = API_CONFIGS[selectedModel] || API_CONFIGS.custom
    const baseURL = selectedModel === 'custom' ? apiUrl : apiConfig.baseURL
    
    if (!baseURL) {
      throw new Error('请配置API地址')
    }
    
    // 智能分割文本为chunks
    const chunks = intelligentTextChunking(text)
    console.log('文本分割结果:', chunks)
    
    // 构建增强的prompt，要求LLM按照指定格式返回结果
    const enhancedPrompt = `${prompt}

请严格按照以下格式返回分析结果，每个问题必须包含三行：
第一行：原文chunk（必须与原文完全一致）
第二行：详细错误原因
第三行：修改建议

如果没有问题就忽略该chunk。每个问题之间用空行分隔。`
    
    // 构建请求
    const response = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: apiConfig.model,
        messages: [
          {
            role: 'system',
            content: enhancedPrompt
          },
          {
            role: 'user',
            content: `请分析以下专利文本，依次按照"句号/感叹号/问号/段落"的维度进行分割分析：\n\n${text}\n\n`
          }
        ],
        temperature: 0.7,
        max_tokens: 2000
      })
    })
    
    if (!response.ok) {
      const errorText = await response.text()
      console.error('API响应错误:', errorText)
      throw new Error(`API请求失败: ${response.status} ${response.statusText}`)
    }
    
    const data = await response.json()
    console.log('LLM API响应:', data)
    
    const analysisResult = data.choices?.[0]?.message?.content || ''
    
    if (!analysisResult) {
      console.warn('LLM返回了空的分析结果，使用备用分析')
      return createFallbackAnnotations('LLM分析结果为空', text)
    }
    
    console.log('LLM分析结果:', analysisResult)
    // 解析分析结果并生成批注
    const annotations = parseAnalysisResult(analysisResult, text)
    console.log('解析后的批注:', annotations)
    return annotations
    
  } catch (error) {
    console.error('LLM分析失败:', error)
    throw error
  }
}

/**
 * 解析LLM分析结果，提取问题片段和批注
 * @param {string} analysisResult - LLM分析结果
 * @param {string} originalText - 原始文本
 * @returns {Array} - 解析后的批注数组
 */
function parseAnalysisResult(analysisResult, originalText) {
  const annotations = []
  
  try {
    // 清理LLM返回结果中的HTML标签和多余空白
    const cleanedResult = analysisResult
      .replace(/<\/?[^>]+(>|$)/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .trim()
    
    console.log('清理后的LLM结果:', cleanedResult)
    
    // 按空行分割，每个问题应该是一个独立的块
    const problemBlocks = cleanedResult.split(/\n\s*\n/).filter(block => block.trim())
    
    console.log('分割后的问题块数量:', problemBlocks.length)
    
    for (let i = 0; i < problemBlocks.length; i++) {
      const block = problemBlocks[i]
      const lines = block.split('\n').filter(line => line.trim())
      
      console.log(`处理第${i+1}个问题块，行数:`, lines.length)
      
      if (lines.length >= 3) {
        // 严格验证三行格式：原文chunk、错误原因、修改建议
        const originalChunk = lines[0].trim()
        const errorReason = lines[1].trim()
        const suggestion = lines[2].trim()
        
        // 验证内容质量
        if (originalChunk.length < 5) {
          console.warn(`第${i+1}个块的原文chunk太短，跳过:`, originalChunk)
          continue
        }
        
        if (errorReason.length < 10) {
          console.warn(`第${i+1}个块的错误原因太简单，跳过:`, errorReason)
          continue
        }
        
        // 在原文中查找chunk的位置
        const chunkIndex = findChunkInText(originalChunk, originalText)
        
        if (chunkIndex !== -1) {
          const annotation = {
            text: originalChunk,
            startIndex: chunkIndex,
            endIndex: chunkIndex + originalChunk.length,
            annotation: `错误原因：${errorReason}\n\n修改建议：${suggestion}`
          }
          annotations.push(annotation)
          console.log(`成功添加第${annotations.length}个批注:`, {
            text: originalChunk.substring(0, 20) + '...',
            startIndex: chunkIndex,
            length: originalChunk.length
          })
        } else {
          console.warn(`第${i+1}个块的原文chunk在原文中未找到:`, originalChunk.substring(0, 30))
        }
      } else if (lines.length >= 2) {
        // 两行格式：尝试识别原文和问题描述
        const firstLine = lines[0].trim()
        const secondLine = lines[1].trim()
        
        if (firstLine.length >= 5 && secondLine.length >= 10) {
          const chunkIndex = findChunkInText(firstLine, originalText)
          
          if (chunkIndex !== -1) {
            annotations.push({
              text: firstLine,
              startIndex: chunkIndex,
              endIndex: chunkIndex + firstLine.length,
              annotation: secondLine
            })
            console.log(`添加两行格式批注:`, firstLine.substring(0, 20))
          }
        }
      } else {
        console.warn(`第${i+1}个块格式不符合要求，行数不足:`, lines.length)
      }
    }
    
    // 如果没有找到结构化的结果，尝试其他解析方法
    if (annotations.length === 0) {
      console.log('未找到标准格式结果，尝试备用解析方法')
      return parseAlternativeFormat(cleanedResult, originalText)
    }
    
    console.log('最终解析到的批注数量:', annotations.length)
    return annotations
    
  } catch (error) {
    console.error('解析分析结果失败:', error)
    return createFallbackAnnotations(analysisResult, originalText)
  }
}

/**
 * 在文本中查找chunk的位置，支持模糊匹配
 * @param {string} chunk - 要查找的文本块
 * @param {string} text - 原始文本
 * @returns {number} - 找到的位置索引，未找到返回-1
 */
function findChunkInText(chunk, text) {
  if (!chunk || !text) return -1
  
  // 清理chunk和text，移除多余的空白字符
  const cleanChunk = chunk.replace(/\s+/g, ' ').trim()
  const cleanText = text.replace(/\s+/g, ' ')
  
  // 直接查找
  let index = cleanText.indexOf(cleanChunk)
  if (index !== -1) {
    // 需要映射回原始文本的位置
    return mapCleanIndexToOriginal(index, text, cleanText)
  }
  
  // 模糊匹配：去除标点符号后查找
  const chunkNoPunct = cleanChunk.replace(/[。！？，、；：]/g, '')
  const textNoPunct = cleanText.replace(/[。！？，、；：]/g, '')
  
  index = textNoPunct.indexOf(chunkNoPunct)
  if (index !== -1) {
    return mapCleanIndexToOriginal(index, text, textNoPunct)
  }
  
  // 如果还是找不到，尝试查找chunk的前半部分
  if (cleanChunk.length > 20) {
    const partialChunk = cleanChunk.substring(0, 20)
    index = cleanText.indexOf(partialChunk)
    if (index !== -1) {
      return mapCleanIndexToOriginal(index, text, cleanText)
    }
  }
  
  return -1
}

/**
 * 将清理后文本的索引映射回原始文本的索引
 * @param {number} cleanIndex - 清理后文本的索引
 * @param {string} originalText - 原始文本
 * @param {string} cleanText - 清理后的文本
 * @returns {number} - 原始文本中的索引
 */
function mapCleanIndexToOriginal(cleanIndex, originalText, cleanText) {
  // 简化实现：直接在原始文本中查找
  const targetSubstring = cleanText.substring(cleanIndex, cleanIndex + 10)
  return originalText.indexOf(targetSubstring.replace(/\s+/g, ' '))
}

/**
 * 解析其他格式的LLM返回结果
 * @param {string} result - LLM返回结果
 * @param {string} originalText - 原始文本
 * @returns {Array} - 解析后的批注数组
 */
function parseAlternativeFormat(result, originalText) {
  const annotations = []
  const lines = result.split('\n').filter(line => line.trim())
  
  for (const line of lines) {
    // 查找引号中的文本
    const quotedMatches = line.match(/[""'']([^""'']+)[""'']/g)
    if (quotedMatches) {
      for (const match of quotedMatches) {
        const text = match.replace(/[""'']/g, '')
        const index = findChunkInText(text, originalText)
        if (index !== -1) {
          annotations.push({
            text: text,
            startIndex: index,
            endIndex: index + text.length,
            annotation: line.replace(match, '').trim() || '发现潜在问题，请检查此处表述是否符合专利规范。'
          })
        }
      }
    }
  }
  
  return annotations.length > 0 ? annotations : createFallbackAnnotations(result, originalText)
}

/**
 * 处理批注数组，应用最小长度限制和重叠检测
 * @param {Array} annotations - 原始批注数组
 * @param {string} originalText - 原始文本
 * @returns {Array} - 处理后的批注数组
 */
export function processAnnotations(annotations, originalText) {
  if (!annotations || annotations.length === 0) return []
  
  // 1. 过滤掉长度小于10个字符的chunk
  let filteredAnnotations = annotations.filter(annotation => {
    const textLength = annotation.text ? annotation.text.length : (annotation.endIndex - annotation.startIndex)
    return textLength >= 10
  })
  
  // 2. 扩展过短的chunk到至少10个字符
  filteredAnnotations = filteredAnnotations.map(annotation => {
    const currentLength = annotation.endIndex - annotation.startIndex
    if (currentLength < 10) {
      // 尝试向前后扩展
      const expandLength = Math.ceil((10 - currentLength) / 2)
      let newStart = Math.max(0, annotation.startIndex - expandLength)
      let newEnd = Math.min(originalText.length, annotation.endIndex + expandLength)
      
      // 确保至少10个字符
      if (newEnd - newStart < 10) {
        if (newEnd < originalText.length) {
          newEnd = Math.min(originalText.length, newStart + 10)
        } else {
          newStart = Math.max(0, newEnd - 10)
        }
      }
      
      return {
        ...annotation,
        startIndex: newStart,
        endIndex: newEnd,
        text: originalText.substring(newStart, newEnd)
      }
    }
    return annotation
  })
  
  // 3. 检测和处理重叠
  return removeOverlaps(filteredAnnotations)
}

/**
 * 移除重叠的批注
 * @param {Array} annotations - 批注数组
 * @returns {Array} - 去重后的批注数组
 */
function removeOverlaps(annotations) {
  if (annotations.length <= 1) return annotations
  
  // 按起始位置排序
  const sorted = [...annotations].sort((a, b) => a.startIndex - b.startIndex)
  const result = []
  
  for (let i = 0; i < sorted.length; i++) {
    const current = sorted[i]
    let hasOverlap = false
    
    // 检查与已添加的批注是否重叠
    for (let j = 0; j < result.length; j++) {
      const existing = result[j]
      
      // 检测重叠：当前批注的开始位置在已存在批注范围内，或结束位置在已存在批注范围内
      if ((current.startIndex >= existing.startIndex && current.startIndex < existing.endIndex) ||
          (current.endIndex > existing.startIndex && current.endIndex <= existing.endIndex) ||
          (current.startIndex <= existing.startIndex && current.endIndex >= existing.endIndex)) {
        
        // 合并重叠的批注
        const mergedStart = Math.min(current.startIndex, existing.startIndex)
        const mergedEnd = Math.max(current.endIndex, existing.endIndex)
        
        result[j] = {
          ...existing,
          startIndex: mergedStart,
          endIndex: mergedEnd,
          text: existing.text, // 保持原有文本
          annotation: existing.annotation + '\n\n' + current.annotation // 合并批注内容
        }
        
        hasOverlap = true
        break
      }
    }
    
    // 如果没有重叠，直接添加
    if (!hasOverlap) {
      result.push(current)
    }
  }
  
  return result
}

/**
 * 创建备用的批注（当无法解析结构化结果时）
 * @param {string} analysisResult - 分析结果
 * @param {string} originalText - 原始文本
 * @returns {Array} - 批注数组
 */
function createFallbackAnnotations(analysisResult, originalText) {
  // 清理LLM返回结果中的HTML标签
  const cleanedResult = analysisResult.replace(/<\/?[^>]+(>|$)/g, '').replace(/&nbsp;/g, ' ')
  
  // 简单的关键词匹配，标记可能有问题的片段
  const problemKeywords = ['等', '及其他', '诸如', '比如', '例如', '包括但不限于']
  const annotations = []
  
  for (const keyword of problemKeywords) {
    let index = originalText.indexOf(keyword)
    while (index !== -1) {
      // 找到包含关键词的句子
      const sentenceStart = Math.max(0, originalText.lastIndexOf('。', index) + 1)
      const sentenceEnd = originalText.indexOf('。', index)
      const sentence = originalText.substring(sentenceStart, sentenceEnd !== -1 ? sentenceEnd + 1 : originalText.length)
      
      // 确保句子长度至少10个字符
      if (sentence.trim().length >= 10) {
        annotations.push({
          text: sentence.trim(),
          startIndex: sentenceStart,
          endIndex: sentenceEnd !== -1 ? sentenceEnd + 1 : originalText.length,
          annotation: `检测到可能的问题：使用了"${keyword}"等不确定性表述。\n\n建议：在专利申请中应避免使用不确定性的表述，建议具体列举或使用更精确的描述。\n\nLLM分析结果：\n${cleanedResult}`
        })
      }
      
      index = originalText.indexOf(keyword, index + 1)
    }
  }
  
  // 如果没有找到关键词，创建一个通用的批注
  if (annotations.length === 0) {
    const chunkLength = Math.max(10, Math.min(100, originalText.length))
    annotations.push({
      text: originalText.substring(0, chunkLength),
      startIndex: 0,
      endIndex: chunkLength,
      annotation: `LLM分析结果：\n${cleanedResult}`
    })
  }
  
  // 应用处理逻辑
  return processAnnotations(annotations, originalText)
}


/**
 * 将批注应用到文本中，生成带有标注的HTML
 * @param {string} originalText - 原始文本
 * @param {Array} annotations - 批注数组
 * @returns {string} - 带有批注的HTML
 */
export function applyAnnotations(originalText, annotations) {
  if (!annotations || annotations.length === 0) {
    return originalText.replace(/\n/g, '<br>')
  }
  
  // 应用处理逻辑：最小长度限制和重叠检测
  const processedAnnotations = processAnnotations(annotations, originalText)
  
  // 按照起始位置排序，从后往前处理避免位置偏移
  const sortedAnnotations = [...processedAnnotations].sort((a, b) => b.startIndex - a.startIndex)
  
  let result = originalText
  
  for (let i = 0; i < sortedAnnotations.length; i++) {
    const annotation = sortedAnnotations[i]
    const { startIndex, endIndex, text, annotation: comment } = annotation
    
    // 确保索引有效
    if (startIndex >= 0 && endIndex <= result.length && startIndex < endIndex) {
      const beforeText = result.substring(0, startIndex)
      const annotatedText = result.substring(startIndex, endIndex)
      const afterText = result.substring(endIndex)
      
      // 创建带有批注的HTML，只对HTML特殊字符进行转义，保留中文字符
      const safeComment = comment.replace(/"/g, '&quot;').replace(/'/g, '&#39;')
      const safeAnnotatedText = annotatedText.replace(/</g, '&lt;').replace(/>/g, '&gt;')
      const safeCommentForTooltip = comment.replace(/</g, '&lt;').replace(/>/g, '&gt;')
      
      const annotatedHTML = `<span class="annotation" data-annotation="${safeComment}" data-index="${i}">${safeAnnotatedText}<span class="annotation-indicator"></span></span>`
      
      result = beforeText + annotatedHTML + afterText
    }
  }
  
  return result.replace(/\n/g, '<br>')
}

/**
 * 将批注应用到文本中，只生成视觉标记，不显示批注文字
 * @param {string} originalText - 原始文本
 * @param {Array} annotations - 批注数组
 * @returns {string} - 带有视觉标记但无批注文字的HTML
 */
export function applyVisualAnnotations(originalText, annotations) {
  if (!annotations || annotations.length === 0) {
    // 如果包含HTML标签（如图片），直接返回，否则转换换行符
    return originalText.includes('<') ? originalText : originalText.replace(/\n/g, '<br>')
  }
  
  // 应用处理逻辑：最小长度限制和重叠检测
  const processedAnnotations = processAnnotations(annotations, originalText)
  
  // 创建一个数组来标记每个字符是否需要高亮
  const charAnnotations = new Array(originalText.length).fill(null)
  
  // 标记需要高亮的字符
  for (let i = 0; i < processedAnnotations.length; i++) {
    const annotation = processedAnnotations[i]
    const { startIndex, endIndex, annotation: comment } = annotation
    
    // 确保索引有效
    if (startIndex >= 0 && endIndex <= originalText.length && startIndex < endIndex) {
      for (let j = startIndex; j < endIndex; j++) {
        charAnnotations[j] = {
          annotationIndex: i,
          comment: comment,
          isStart: j === startIndex,
          isEnd: j === endIndex - 1
        }
      }
    }
  }
  
  // 构建结果HTML
  let result = ''
  let inAnnotation = false
  let currentAnnotation = null
  
  // 检查是否包含HTML标签
  const hasHtmlTags = /<[^>]+>/g.test(originalText)
  
  if (hasHtmlTags) {
    // 如果包含HTML标签，使用更复杂的处理逻辑
    return applyAnnotationsWithHtmlPreservation(originalText, processedAnnotations)
  }
  
  // 简单文本处理
  for (let i = 0; i < originalText.length; i++) {
    const char = originalText[i]
    const annotation = charAnnotations[i]
    
    if (annotation && !inAnnotation) {
      // 开始一个新的高亮区域
      const safeComment = escapeHtmlAttribute(annotation.comment)
      result += `<span class="annotation" data-annotation="${safeComment}" data-index="${annotation.annotationIndex}" id="annotation-${annotation.annotationIndex}">`
      inAnnotation = true
      currentAnnotation = annotation
    } else if (!annotation && inAnnotation) {
      // 结束当前高亮区域
      result += '<span class="annotation-indicator"></span></span>'
      inAnnotation = false
      currentAnnotation = null
    }
    
    // 添加字符（保持格式）
    if (char === '\n') {
      result += '<br>'
    } else {
      result += char
    }
    
    // 如果是最后一个字符且在高亮区域内，需要关闭标签
    if (i === originalText.length - 1 && inAnnotation) {
      result += '<span class="annotation-indicator"></span></span>'
    }
  }
  
  return result
}

/**
 * 处理包含HTML标签的文本，保持格式完整性
 * @param {string} originalText - 原始文本
 * @param {Array} annotations - 批注数组
 * @returns {string} - 处理后的HTML
 */
function applyAnnotationsWithHtmlPreservation(originalText, annotations) {
  // 按照起始位置排序，从后往前处理避免位置偏移
  const sortedAnnotations = [...annotations].sort((a, b) => b.startIndex - a.startIndex)
  
  let result = originalText
  
  for (let i = 0; i < sortedAnnotations.length; i++) {
    const annotation = sortedAnnotations[i]
    const { startIndex, endIndex, annotation: comment } = annotation
    
    // 确保索引有效
    if (startIndex >= 0 && endIndex <= result.length && startIndex < endIndex) {
      const beforeText = result.substring(0, startIndex)
      const annotatedText = result.substring(startIndex, endIndex)
      const afterText = result.substring(endIndex)
      
      // 检查annotatedText是否包含HTML标签
      const hasHtmlInAnnotation = /<[^>]+>/g.test(annotatedText)
      
      if (hasHtmlInAnnotation) {
        // 如果批注区域包含HTML标签，跳过此批注以避免破坏HTML结构
        console.warn('跳过包含HTML标签的批注区域:', annotatedText.substring(0, 50))
        continue
      }
      
      // 创建批注HTML
      const safeComment = escapeHtmlAttribute(comment)
      const annotatedHTML = `<span class="annotation" data-annotation="${safeComment}" data-index="${i}" id="annotation-${i}">${annotatedText}<span class="annotation-indicator"></span></span>`
      
      result = beforeText + annotatedHTML + afterText
    }
  }
  
  // 转换换行符，但保持HTML标签不变
  return result.replace(/\n(?![^<]*>)/g, '<br>')
}

/**
 * 安全地转义HTML属性值
 * @param {string} text - 要转义的文本
 * @returns {string} - 转义后的文本
 */
function escapeHtmlAttribute(text) {
  if (typeof text !== 'string') return ''
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
}

/**
 * 转义HTML字符
 * @param {string} text - 要转义的文本
 * @returns {string} - 转义后的文本
 */
function escapeHtml(text) {
  if (typeof text !== 'string') return ''
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * 模拟LLM分析（用于演示和测试）
 * @param {string} text - 要分析的文本
 * @param {string} prompt - 分析提示词
 * @returns {Promise<Array>} - 模拟的分析结果
 */
export async function mockLLMAnalysis(text, prompt) {
  // 模拟API调用延迟
  await new Promise(resolve => setTimeout(resolve, 2000))
  
  const annotations = []
  
  // 查找常见的专利写作问题
  const issues = [
    { keyword: '等', message: '在权利要求书中不应使用"等"字，应具体列举所有要素。' },
    { keyword: '及其他', message: '"及其他"表述不够具体，建议明确列举。' },
    { keyword: '诸如', message: '"诸如"等举例性表述在权利要求中应谨慎使用。' },
    { keyword: '比如', message: '"比如"等口语化表述不适合在专利文件中使用。' },
    { keyword: '包括但不限于', message: '"包括但不限于"在权利要求中可能导致保护范围不明确。' },
    { keyword: '可以', message: '"可以"表述不够确定，建议使用"能够"或"用于"。' },
    { keyword: '大概', message: '"大概"等不确定表述不适合在专利文件中使用。' },
    { keyword: '大约', message: '"大约"等模糊表述应避免，建议给出具体数值范围。' },
    { keyword: '一般', message: '"一般"等泛化表述缺乏具体性。' },
    { keyword: '通常', message: '"通常"等表述在专利中应谨慎使用。' }
  ]
  
  for (const issue of issues) {
    let index = text.indexOf(issue.keyword)
    while (index !== -1) {
      // 找到包含关键词的句子
      const sentenceStart = Math.max(0, text.lastIndexOf('。', index) + 1, text.lastIndexOf('\n', index) + 1)
      const sentenceEnd = Math.min(
        text.indexOf('。', index) !== -1 ? text.indexOf('。', index) + 1 : text.length,
        text.indexOf('\n', index) !== -1 ? text.indexOf('\n', index) : text.length
      )
      
      const sentence = text.substring(sentenceStart, sentenceEnd).trim()
      
      // 确保句子长度至少10个字符
      if (sentence.length >= 10) {
        annotations.push({
          text: sentence,
          startIndex: sentenceStart,
          endIndex: sentenceEnd,
          annotation: `问题：${issue.message}\n\n建议：请修改为更具体和明确的表述，避免使用不确定性词汇。`
        })
      }
      
      index = text.indexOf(issue.keyword, index + 1)
    }
  }
  
  // 应用处理逻辑（最小长度和重叠检测）
  return processAnnotations(annotations, text)
}